import {
  encodePcmFrame,
  type ClientWsControlMessage,
  type LiveConnectionState,
  type LiveTranscriptSegment,
  type ServerWsMessage,
} from '../shared/protocol.js';

export interface LiveTranscriptionCallbacks {
  onStateChange?: (state: LiveConnectionState, detail?: string) => void;
  onInterim?: (text: string, startMs: number, endMs: number) => void;
  onSegmentsChange?: (segments: LiveTranscriptSegment[]) => void;
  onError?: (message: string, recoverable: boolean) => void;
}

export interface WebSocketLike {
  readyState: number;
  binaryType: string;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null;
  send(data: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
}

export interface LiveTranscriptionClientOptions {
  wsBaseUrl?: string;
  maxReconnectAttempts?: number;
  baseReconnectDelayMs?: number;
  createWebSocket?: (url: string) => WebSocketLike;
}

const WS_OPEN = 1;

export function resolveDefaultWsUrl(meetingId: string): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws/transcribe/${encodeURIComponent(meetingId)}`;
}

export class LiveTranscriptionClient {
  private readonly meetingId: string;
  private readonly callbacks: LiveTranscriptionCallbacks;
  private readonly maxReconnectAttempts: number;
  private readonly baseReconnectDelayMs: number;
  private readonly createWebSocket: (url: string) => WebSocketLike;
  private readonly wsUrl: string;

  private ws: WebSocketLike | null = null;
  private state: LiveConnectionState = 'idle';
  private segments: LiveTranscriptSegment[] = [];
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private manuallyStopped = false;

  constructor(
    meetingId: string,
    callbacks: LiveTranscriptionCallbacks = {},
    options: LiveTranscriptionClientOptions = {}
  ) {
    this.meetingId = meetingId;
    this.callbacks = callbacks;
    this.maxReconnectAttempts = options.maxReconnectAttempts ?? 3;
    this.baseReconnectDelayMs = options.baseReconnectDelayMs ?? 500;
    this.createWebSocket =
      options.createWebSocket ?? ((url: string) => new WebSocket(url) as unknown as WebSocketLike);
    this.wsUrl = options.wsBaseUrl
      ? `${options.wsBaseUrl.replace(/\/$/, '')}/ws/transcribe/${encodeURIComponent(meetingId)}`
      : resolveDefaultWsUrl(meetingId);
  }

  getState(): LiveConnectionState {
    return this.state;
  }

  getSegments(): readonly LiveTranscriptSegment[] {
    return this.segments;
  }

  connect(): void {
    if (this.manuallyStopped) return;
    if (this.ws && this.ws.readyState === WS_OPEN) return;

    this.clearReconnectTimer();
    this.setState(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    try {
      const ws = this.createWebSocket(this.wsUrl);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      ws.onopen = () => {
        this.reconnectAttempts = 0;
        this.setState('connected');
      };

      ws.onmessage = (ev) => {
        if (typeof ev.data !== 'string') return;
        this.handleServerMessage(ev.data);
      };

      ws.onerror = () => {
        // Handled cleanly via onclose; never throw into audio capture loop.
      };

      ws.onclose = (ev) => {
        this.ws = null;
        if (this.manuallyStopped) {
          this.setState('stopped');
          return;
        }
        // Code 1011 = non-recoverable server configuration failure (e.g. missing API key)
        if (ev.code === 1011) {
          this.setState('degraded', ev.reason || 'Live transcription unavailable');
          return;
        }
        this.scheduleReconnect();
      };
    } catch (err) {
      this.callbacks.onError?.(
        err instanceof Error ? err.message : 'Failed to open live transcription socket',
        true
      );
      this.scheduleReconnect();
    }
  }

  /**
   * Non-throwing PCM sender safe to wire directly into AudioCaptureEngine.onPcmChunk.
   */
  sendPcmChunk(pcm: ArrayBuffer, elapsedMs: number): void {
    if (this.manuallyStopped || !this.ws || this.ws.readyState !== WS_OPEN) {
      return;
    }
    try {
      this.ws.send(encodePcmFrame(elapsedMs, pcm));
    } catch {
      // Never propagate socket send exceptions back into the audio capture pipeline
    }
  }

  pause(): void {
    this.sendControl({ type: 'pause' });
  }

  resume(): void {
    this.sendControl({ type: 'resume' });
  }

  stop(): void {
    this.manuallyStopped = true;
    this.clearReconnectTimer();
    if (this.ws && this.ws.readyState === WS_OPEN) {
      this.sendControl({ type: 'stop' });
    } else {
      this.dispose();
    }
  }

  dispose(): void {
    this.manuallyStopped = true;
    this.clearReconnectTimer();
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      try {
        this.ws.close(1000, 'Disposed');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    if (this.state !== 'degraded') {
      this.setState('stopped');
    }
  }

  private sendControl(msg: ClientWsControlMessage): void {
    if (!this.ws || this.ws.readyState !== WS_OPEN) return;
    try {
      this.ws.send(JSON.stringify(msg));
    } catch {
      // ignore
    }
  }

  private handleServerMessage(raw: string): void {
    let msg: ServerWsMessage;
    try {
      msg = JSON.parse(raw) as ServerWsMessage;
    } catch {
      return;
    }

    if (msg.type === 'ready') {
      this.setState('connected');
    } else if (msg.type === 'interim') {
      this.callbacks.onInterim?.(msg.text, msg.startMs, msg.endMs);
    } else if (msg.type === 'final') {
      this.applyFinalSegment(msg.segment, msg.replacedSegmentId);
      this.callbacks.onInterim?.('', msg.segment.endMs, msg.segment.endMs);
    } else if (msg.type === 'status') {
      this.setState(msg.state, msg.detail);
    } else if (msg.type === 'error') {
      this.callbacks.onError?.(msg.message, msg.recoverable);
      if (!msg.recoverable) {
        this.manuallyStopped = true;
        this.setState('degraded', msg.message);
      }
    }
  }

  private applyFinalSegment(segment: LiveTranscriptSegment, replacedSegmentId?: string): void {
    if (replacedSegmentId) {
      const idx = this.segments.findIndex((s) => s.id === replacedSegmentId);
      if (idx !== -1) {
        this.segments = [
          ...this.segments.slice(0, idx),
          segment,
          ...this.segments.slice(idx + 1),
        ];
        this.callbacks.onSegmentsChange?.(this.segments);
        return;
      }
    }

    const existingIdx = this.segments.findIndex((s) => s.id === segment.id);
    if (existingIdx !== -1) {
      this.segments = [
        ...this.segments.slice(0, existingIdx),
        segment,
        ...this.segments.slice(existingIdx + 1),
      ];
    } else {
      this.segments = [...this.segments, segment];
    }
    this.callbacks.onSegmentsChange?.(this.segments);
  }

  private scheduleReconnect(): void {
    if (this.manuallyStopped) return;
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.setState('degraded', 'Live transcription disconnected; recording continues locally.');
      return;
    }

    const attempt = this.reconnectAttempts;
    this.reconnectAttempts += 1;
    const delayMs = this.baseReconnectDelayMs * Math.pow(2, attempt);
    this.setState('reconnecting', `Reconnecting (${this.reconnectAttempts}/${this.maxReconnectAttempts})...`);
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private setState(next: LiveConnectionState, detail?: string): void {
    this.state = next;
    this.callbacks.onStateChange?.(next, detail);
  }
}
