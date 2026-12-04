import { normalizeCaptureError } from './errors';
import {
  AudioCaptureError,
  type AudioCaptureCallbacks,
  type AudioSourceMode,
  type CaptureStatus,
  type RecordedAudioResult,
} from './types';

export interface AudioCaptureEngineOptions {
  workletUrl?: string;
  now?: () => number;
  timesliceMs?: number;
}

const PREFERRED_MIME_TYPES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

export function selectSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  for (const mime of PREFERRED_MIME_TYPES) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

export class AudioCaptureEngine {
  private readonly callbacks: AudioCaptureCallbacks;
  private readonly workletUrl: string;
  private readonly now: () => number;
  private readonly timesliceMs: number;

  private status: CaptureStatus = 'idle';
  private source: AudioSourceMode | null = null;
  private rawStreams: MediaStream[] = [];
  private audioStreams: MediaStream[] = [];
  private mediaRecorder: MediaRecorder | null = null;
  private audioContext: AudioContext | null = null;
  private sourceNodes: MediaStreamAudioSourceNode[] = [];
  private mixerGainNode: GainNode | null = null;
  private destinationNode: MediaStreamAudioDestinationNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private silentGainNode: GainNode | null = null;

  private recordedChunks: Blob[] = [];
  private selectedMimeType = '';
  private accumulatedActiveMs = 0;
  private activeSegmentStartedAt: number | null = null;
  private stopPromise: Promise<RecordedAudioResult> | null = null;
  private resolveStop: ((result: RecordedAudioResult) => void) | null = null;
  private rejectStop: ((err: AudioCaptureError) => void) | null = null;
  private trackCleanupFns: Array<() => void> = [];
  private isTearingDown = false;

  constructor(callbacks: AudioCaptureCallbacks = {}, options: AudioCaptureEngineOptions = {}) {
    this.callbacks = callbacks;
    this.workletUrl = options.workletUrl ?? '/worklets/pcm-processor.js';
    this.now = options.now ?? (() => Date.now());
    this.timesliceMs = options.timesliceMs ?? 500;
  }

  getStatus(): CaptureStatus {
    return this.status;
  }

  getActiveMimeType(): string {
    return this.selectedMimeType;
  }

  getSampleRate(): number | null {
    return this.audioContext?.sampleRate ?? null;
  }

  getElapsedMs(): number {
    if (this.status === 'recording' && this.activeSegmentStartedAt !== null) {
      return this.accumulatedActiveMs + Math.max(0, this.now() - this.activeSegmentStartedAt);
    }
    return this.accumulatedActiveMs;
  }

  async start(source: AudioSourceMode): Promise<void> {
    if (
      this.status === 'requesting_permission' ||
      this.status === 'recording' ||
      this.status === 'paused' ||
      this.status === 'stopping'
    ) {
      throw new AudioCaptureError(
        'UNKNOWN',
        `Cannot start capture while engine is in "${this.status}" state.`
      );
    }

    this.assertBrowserSupport(source);
    this.resetSessionData();
    this.source = source;
    this.setStatus('requesting_permission');

    let acquired: { rawStreams: MediaStream[]; audioStreams: MediaStream[] };
    try {
      acquired = await this.acquireStreams(source);
    } catch (err) {
      const normalized =
        err instanceof AudioCaptureError ? err : normalizeCaptureError(err, source);
      this.setStatus('error');
      this.callbacks.onError?.(normalized);
      throw normalized;
    }

    this.rawStreams = acquired.rawStreams;
    this.audioStreams = acquired.audioStreams;

    try {
      const recorderStream = await this.setupAudioPipeline(acquired.audioStreams);
      this.setupMediaRecorder(recorderStream);
    } catch (err) {
      const normalized =
        err instanceof AudioCaptureError
          ? err
          : new AudioCaptureError(
              'WORKLET_INIT_FAILED',
              `Failed to initialize audio capture pipeline: ${
                err instanceof Error ? err.message : String(err)
              }`,
              { recoverable: true, cause: err }
            );
      await this.teardownResources();
      this.setStatus('error');
      this.callbacks.onError?.(normalized);
      throw normalized;
    }

    this.attachUnexpectedTrackEndHandlers(this.rawStreams);

    this.accumulatedActiveMs = 0;
    this.activeSegmentStartedAt = this.now();
    this.mediaRecorder!.start(this.timesliceMs);
    this.setStatus('recording');
  }

  pause(): void {
    if (this.status !== 'recording') return;

    if (this.activeSegmentStartedAt !== null) {
      this.accumulatedActiveMs += Math.max(0, this.now() - this.activeSegmentStartedAt);
      this.activeSegmentStartedAt = null;
    }

    this.workletNode?.port.postMessage({ type: 'setPaused', paused: true });
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      this.mediaRecorder.pause();
    }
    this.callbacks.onLevel?.(0);
    this.setStatus('paused');
  }

  resume(): void {
    if (this.status !== 'paused') return;

    this.activeSegmentStartedAt = this.now();
    this.workletNode?.port.postMessage({ type: 'setPaused', paused: false });
    if (this.mediaRecorder && this.mediaRecorder.state === 'paused') {
      this.mediaRecorder.resume();
    }
    this.setStatus('recording');
  }

  stop(): Promise<RecordedAudioResult> {
    if (this.stopPromise) {
      return this.stopPromise;
    }
    if (this.status !== 'recording' && this.status !== 'paused') {
      return Promise.reject(
        new AudioCaptureError('UNKNOWN', `Cannot stop capture while in "${this.status}" state.`)
      );
    }
    return this.finalizeStop('user');
  }

  async dispose(): Promise<void> {
    this.isTearingDown = true;
    await this.teardownResources();
    if (this.rejectStop) {
      this.rejectStop(
        new AudioCaptureError('UNKNOWN', 'Audio capture was disposed before stopping.', {
          recoverable: false,
        })
      );
      this.resolveStop = null;
      this.rejectStop = null;
      this.stopPromise = null;
    }
    this.isTearingDown = false;
  }

  private assertBrowserSupport(source: AudioSourceMode): void {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices) {
      throw new AudioCaptureError(
        'UNSUPPORTED_BROWSER',
        'MediaDevices API is unavailable. Open Vinxa Web over HTTPS or localhost in desktop Chrome/Edge.',
        { recoverable: false }
      );
    }
    if (
      (source === 'microphone' || source === 'combined') &&
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      throw new AudioCaptureError(
        'UNSUPPORTED_BROWSER',
        'Microphone capture (getUserMedia) is not supported in this browser.',
        { recoverable: false }
      );
    }
    if (
      (source === 'tab' || source === 'combined') &&
      typeof navigator.mediaDevices.getDisplayMedia !== 'function'
    ) {
      throw new AudioCaptureError(
        'UNSUPPORTED_BROWSER',
        'Browser tab capture (getDisplayMedia) is not supported in this browser. Use desktop Chrome or Edge.',
        { recoverable: false }
      );
    }
    if (typeof MediaRecorder === 'undefined') {
      throw new AudioCaptureError(
        'UNSUPPORTED_BROWSER',
        'MediaRecorder API is unavailable in this browser.',
        { recoverable: false }
      );
    }
    if (typeof AudioContext === 'undefined') {
      throw new AudioCaptureError(
        'UNSUPPORTED_BROWSER',
        'Web Audio API (AudioContext) is unavailable in this browser.',
        { recoverable: false }
      );
    }
  }

  private async acquireMicrophoneStream(): Promise<MediaStream> {
    let micStream: MediaStream;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
        video: false,
      });
    } catch (err) {
      throw normalizeCaptureError(err, 'microphone');
    }

    if (micStream.getAudioTracks().length === 0) {
      this.stopAllTracks(micStream);
      throw new AudioCaptureError(
        'MISSING_AUDIO_TRACK',
        'No active audio track was provided by the selected microphone.'
      );
    }

    return micStream;
  }

  private async acquireTabStream(): Promise<{ raw: MediaStream; audioOnly: MediaStream }> {
    let tabStream: MediaStream;
    try {
      tabStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (err) {
      throw normalizeCaptureError(err, 'tab');
    }

    const audioTracks = tabStream.getAudioTracks();
    if (audioTracks.length === 0) {
      this.stopAllTracks(tabStream);
      throw new AudioCaptureError(
        'MISSING_AUDIO_TRACK',
        'No audio track was detected in your shared tab. Re-share and make sure "Share tab audio" is checked.'
      );
    }

    return { raw: tabStream, audioOnly: new MediaStream(audioTracks) };
  }

  private async acquireStreams(
    source: AudioSourceMode
  ): Promise<{ rawStreams: MediaStream[]; audioStreams: MediaStream[] }> {
    if (source === 'microphone') {
      const micStream = await this.acquireMicrophoneStream();
      return { rawStreams: [micStream], audioStreams: [micStream] };
    }

    if (source === 'tab') {
      const tab = await this.acquireTabStream();
      return { rawStreams: [tab.raw], audioStreams: [tab.audioOnly] };
    }

    // Combined mode: acquire tab first (fail fast if user omits tab audio), then mic.
    // If mic acquisition fails, immediately stop already-acquired tab tracks so nothing leaks.
    const tab = await this.acquireTabStream();
    try {
      const micStream = await this.acquireMicrophoneStream();
      return {
        rawStreams: [tab.raw, micStream],
        audioStreams: [tab.audioOnly, micStream],
      };
    } catch (err) {
      this.stopAllTracks(tab.audioOnly);
      this.stopAllTracks(tab.raw);
      throw err;
    }
  }

  private async setupAudioPipeline(audioStreams: MediaStream[]): Promise<MediaStream> {
    const audioContext = new AudioContext();
    this.audioContext = audioContext;

    if (audioContext.state === 'suspended') {
      await audioContext.resume();
    }

    if (!audioContext.audioWorklet) {
      throw new AudioCaptureError(
        'WORKLET_INIT_FAILED',
        'AudioWorklet is unavailable in this browser context. Ensure the page runs over HTTPS or localhost.',
        { recoverable: false }
      );
    }

    await audioContext.audioWorklet.addModule(this.workletUrl);

    const workletNode = new AudioWorkletNode(audioContext, 'pcm-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    const silentGainNode = audioContext.createGain();
    silentGainNode.gain.value = 0;

    workletNode.port.onmessage = (event: MessageEvent) => {
      const msg = event.data as
        | { type: 'pcm'; buffer: ArrayBuffer; rms: number }
        | { type: 'level'; rms: number }
        | undefined;
      if (!msg) return;

      if (msg.type === 'level') {
        if (this.status === 'recording') {
          this.callbacks.onLevel?.(msg.rms);
        }
      } else if (msg.type === 'pcm') {
        if (this.status === 'recording' || this.status === 'stopping') {
          this.callbacks.onPcmChunk?.(msg.buffer, this.getElapsedMs());
          this.callbacks.onLevel?.(msg.rms);
        }
      }
    };

    this.workletNode = workletNode;
    this.silentGainNode = silentGainNode;

    if (audioStreams.length === 1) {
      const sourceNode = audioContext.createMediaStreamSource(audioStreams[0]);
      sourceNode.connect(workletNode);
      workletNode.connect(silentGainNode);
      silentGainNode.connect(audioContext.destination);
      this.sourceNodes = [sourceNode];
      return audioStreams[0];
    }

    // Mix multiple audio streams (e.g. tab + microphone) in one AudioContext
    const mixerGainNode = audioContext.createGain();
    mixerGainNode.gain.value = 1;
    const destinationNode = audioContext.createMediaStreamDestination();

    const sourceNodes: MediaStreamAudioSourceNode[] = [];
    for (const stream of audioStreams) {
      const src = audioContext.createMediaStreamSource(stream);
      src.connect(mixerGainNode);
      sourceNodes.push(src);
    }

    mixerGainNode.connect(destinationNode);
    mixerGainNode.connect(workletNode);
    workletNode.connect(silentGainNode);
    silentGainNode.connect(audioContext.destination);

    this.sourceNodes = sourceNodes;
    this.mixerGainNode = mixerGainNode;
    this.destinationNode = destinationNode;
    return destinationNode.stream;
  }

  private setupMediaRecorder(audioStream: MediaStream): void {
    const mimeType = selectSupportedMimeType();
    this.selectedMimeType = mimeType;
    this.recordedChunks = [];

    const recorder = mimeType
      ? new MediaRecorder(audioStream, { mimeType })
      : new MediaRecorder(audioStream);

    if (!this.selectedMimeType && recorder.mimeType) {
      this.selectedMimeType = recorder.mimeType;
    }

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        this.recordedChunks.push(event.data);
      }
    };

    recorder.onerror = () => {
      const recErr = new AudioCaptureError(
        'RECORDER_FAILED',
        'MediaRecorder encountered an error while recording audio.'
      );
      this.callbacks.onError?.(recErr);
    };

    this.mediaRecorder = recorder;
  }

  private attachUnexpectedTrackEndHandlers(streams: MediaStream[]): void {
    this.detachTrackHandlers();
    for (const stream of streams) {
      for (const track of stream.getTracks()) {
        const onEnded = () => {
          if (this.isTearingDown) return;
          if (this.status === 'recording' || this.status === 'paused') {
            void this.finalizeStop('track_ended').catch(() => {});
          }
        };
        track.addEventListener('ended', onEnded);
        this.trackCleanupFns.push(() => track.removeEventListener('ended', onEnded));
      }
    }
  }

  private detachTrackHandlers(): void {
    for (const fn of this.trackCleanupFns) {
      fn();
    }
    this.trackCleanupFns = [];
  }

  private finalizeStop(stoppedReason: 'user' | 'track_ended'): Promise<RecordedAudioResult> {
    if (this.stopPromise) return this.stopPromise;

    this.stopPromise = new Promise<RecordedAudioResult>((resolve, reject) => {
      this.resolveStop = resolve;
      this.rejectStop = reject;
    });

    if (this.status === 'recording' && this.activeSegmentStartedAt !== null) {
      this.accumulatedActiveMs += Math.max(0, this.now() - this.activeSegmentStartedAt);
      this.activeSegmentStartedAt = null;
    }

    const durationMs = this.accumulatedActiveMs;
    const activeSource = this.source ?? 'microphone';
    this.setStatus('stopping');
    this.detachTrackHandlers();

    try {
      this.workletNode?.port.postMessage({ type: 'stop' });
    } catch {
      // Ignore if worklet port already closed
    }

    const recorder = this.mediaRecorder;
    const finishWithBlob = async () => {
      const mimeType =
        this.selectedMimeType || recorder?.mimeType || this.recordedChunks[0]?.type || 'audio/webm';
      const blob = new Blob(this.recordedChunks, { type: mimeType });
      await this.teardownResources();
      this.callbacks.onLevel?.(0);
      this.setStatus('stopped');

      const result: RecordedAudioResult = {
        blob,
        mimeType,
        durationMs,
        sizeBytes: blob.size,
        source: activeSource,
        stoppedReason,
      };
      this.callbacks.onStopped?.(result);
      this.resolveStop?.(result);
      this.resolveStop = null;
      this.rejectStop = null;
      this.stopPromise = null;
    };

    if (!recorder || recorder.state === 'inactive') {
      void finishWithBlob();
      return this.stopPromise;
    }

    recorder.onstop = () => {
      void finishWithBlob();
    };

    try {
      recorder.stop();
    } catch {
      void finishWithBlob();
    }

    return this.stopPromise;
  }

  private async teardownResources(): Promise<void> {
    this.detachTrackHandlers();

    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      try {
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }

    for (const src of this.sourceNodes) {
      try {
        src.disconnect();
      } catch {
        // ignore
      }
    }
    this.sourceNodes = [];

    if (this.mixerGainNode) {
      try {
        this.mixerGainNode.disconnect();
      } catch {
        // ignore
      }
      this.mixerGainNode = null;
    }

    if (this.destinationNode) {
      this.stopAllTracks(this.destinationNode.stream);
      this.destinationNode = null;
    }

    if (this.silentGainNode) {
      try {
        this.silentGainNode.disconnect();
      } catch {
        // ignore
      }
      this.silentGainNode = null;
    }

    if (this.audioContext) {
      try {
        await this.audioContext.close();
      } catch {
        // ignore
      }
      this.audioContext = null;
    }

    for (const stream of this.audioStreams) {
      this.stopAllTracks(stream);
    }
    this.audioStreams = [];

    for (const stream of this.rawStreams) {
      this.stopAllTracks(stream);
    }
    this.rawStreams = [];

    this.mediaRecorder = null;
  }

  private stopAllTracks(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // ignore
      }
    }
  }

  private resetSessionData(): void {
    this.recordedChunks = [];
    this.selectedMimeType = '';
    this.accumulatedActiveMs = 0;
    this.activeSegmentStartedAt = null;
    this.stopPromise = null;
    this.resolveStop = null;
    this.rejectStop = null;
  }

  private setStatus(next: CaptureStatus): void {
    this.status = next;
    this.callbacks.onStatusChange?.(next);
  }
}
