import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioCaptureEngine } from '../AudioCaptureEngine';
import type { AudioCaptureError, RecordedAudioResult } from '../types';

class FakeMediaStreamTrack {
  readonly kind: 'audio' | 'video';
  readyState: 'live' | 'ended' = 'live';
  stopped = false;
  private listeners = new Map<string, Set<() => void>>();

  constructor(kind: 'audio' | 'video') {
    this.kind = kind;
  }

  stop() {
    this.stopped = true;
    this.readyState = 'ended';
  }

  addEventListener(event: string, cb: () => void) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(cb);
  }

  removeEventListener(event: string, cb: () => void) {
    this.listeners.get(event)?.delete(cb);
  }

  dispatchEnded() {
    this.readyState = 'ended';
    for (const cb of this.listeners.get('ended') ?? []) {
      cb();
    }
  }
}

class FakeMediaStream {
  private tracks: FakeMediaStreamTrack[];

  constructor(tracks: FakeMediaStreamTrack[] = []) {
    this.tracks = tracks;
  }

  getTracks() {
    return this.tracks;
  }

  getAudioTracks() {
    return this.tracks.filter((t) => t.kind === 'audio');
  }

  getVideoTracks() {
    return this.tracks.filter((t) => t.kind === 'video');
  }
}

class FakeMediaRecorder {
  static isTypeSupported = vi.fn((mime: string) => mime === 'audio/webm;codecs=opus');
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(_stream: MediaStream, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? 'audio/webm';
  }

  start() {
    this.state = 'recording';
  }

  pause() {
    this.state = 'paused';
  }

  resume() {
    this.state = 'recording';
  }

  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['fake-audio-bytes'], { type: this.mimeType }) });
    this.onstop?.();
  }
}

let lastWorkletPort: {
  onmessage: ((ev: { data: unknown }) => void) | null;
  postMessage: ReturnType<typeof vi.fn>;
} | null = null;

class FakeAudioContext {
  sampleRate = 48_000;
  state: 'running' | 'suspended' | 'closed' = 'running';
  destination = {};
  audioWorklet = {
    addModule: vi.fn(async () => {}),
  };
  closed = false;

  async resume() {
    this.state = 'running';
  }

  createMediaStreamSource() {
    return { connect: vi.fn(), disconnect: vi.fn() };
  }

  createGain() {
    return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
  }

  async close() {
    this.closed = true;
    this.state = 'closed';
  }
}

class FakeAudioWorkletNode {
  port = {
    onmessage: null as ((ev: { data: unknown }) => void) | null,
    postMessage: vi.fn(),
  };

  constructor() {
    lastWorkletPort = this.port;
  }

  connect = vi.fn();
  disconnect = vi.fn();
}

describe('AudioCaptureEngine', () => {
  let fakeNow = 10_000;

  beforeEach(() => {
    fakeNow = 10_000;
    lastWorkletPort = null;
    vi.stubGlobal('MediaStream', FakeMediaStream);
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('AudioWorkletNode', FakeAudioWorkletNode);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects browser tab capture without audio track and stops video track immediately', async () => {
    const videoOnlyTrack = new FakeMediaStreamTrack('video');
    const stream = new FakeMediaStream([videoOnlyTrack]);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(),
        getDisplayMedia: vi.fn(async () => stream),
      },
    });

    const errors: AudioCaptureError[] = [];
    const engine = new AudioCaptureEngine({ onError: (e) => errors.push(e) });

    await expect(engine.start('tab')).rejects.toMatchObject({
      code: 'MISSING_AUDIO_TRACK',
    });

    expect(videoOnlyTrack.stopped).toBe(true);
    expect(engine.getStatus()).toBe('error');
    expect(errors[0]?.code).toBe('MISSING_AUDIO_TRACK');
  });

  it('normalizes permission denial cleanly', async () => {
    const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' });
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => {
          throw denied;
        }),
        getDisplayMedia: vi.fn(),
      },
    });

    const errors: AudioCaptureError[] = [];
    const engine = new AudioCaptureEngine({ onError: (e) => errors.push(e) });

    await expect(engine.start('microphone')).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    });
    expect(engine.getStatus()).toBe('error');
    expect(errors[0]?.code).toBe('PERMISSION_DENIED');
  });

  it('tracks active duration across pause/resume, gates PCM chunks, and cleans up on stop', async () => {
    const micTrack = new FakeMediaStreamTrack('audio');
    const stream = new FakeMediaStream([micTrack]);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(async () => stream),
        getDisplayMedia: vi.fn(),
      },
    });

    const pcmChunks: Array<{ bytes: number; tMs: number }> = [];
    const engine = new AudioCaptureEngine(
      {
        onPcmChunk: (buf, tMs) => pcmChunks.push({ bytes: buf.byteLength, tMs }),
      },
      { now: () => fakeNow }
    );

    await engine.start('microphone');
    expect(engine.getStatus()).toBe('recording');

    fakeNow = 12_000; // +2s active
    lastWorkletPort?.onmessage?.({
      data: { type: 'pcm', buffer: new ArrayBuffer(3200), rms: 0.2 },
    });
    expect(pcmChunks).toEqual([{ bytes: 3200, tMs: 2_000 }]);

    engine.pause();
    expect(engine.getStatus()).toBe('paused');
    fakeNow = 17_000; // +5s paused (should NOT count)
    lastWorkletPort?.onmessage?.({
      data: { type: 'pcm', buffer: new ArrayBuffer(3200), rms: 0.3 },
    });
    expect(pcmChunks.length).toBe(1);
    expect(engine.getElapsedMs()).toBe(2_000);

    engine.resume();
    expect(engine.getStatus()).toBe('recording');
    fakeNow = 20_000; // +3s active -> total 5s

    const result = await engine.stop();
    expect(engine.getStatus()).toBe('stopped');
    expect(result.durationMs).toBe(5_000);
    expect(result.sizeBytes).toBeGreaterThan(0);
    expect(result.stoppedReason).toBe('user');
    expect(micTrack.stopped).toBe(true);
  });

  it('finalizes and preserves recording when tab share track ends externally', async () => {
    const videoTrack = new FakeMediaStreamTrack('video');
    const audioTrack = new FakeMediaStreamTrack('audio');
    const stream = new FakeMediaStream([videoTrack, audioTrack]);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn(),
        getDisplayMedia: vi.fn(async () => stream),
      },
    });

    let stoppedResult: RecordedAudioResult | null = null;
    const engine = new AudioCaptureEngine(
      {
        onStopped: (res) => {
          stoppedResult = res;
        },
      },
      { now: () => fakeNow }
    );

    await engine.start('tab');
    fakeNow = 13_500;
    videoTrack.dispatchEnded();

    // Allow microtasks for async teardown to complete
    await vi.waitFor(() => {
      expect(stoppedResult).not.toBeNull();
    });

    expect(stoppedResult!.stoppedReason).toBe('track_ended');
    expect(stoppedResult!.durationMs).toBe(3_500);
    expect(stoppedResult!.sizeBytes).toBeGreaterThan(0);
    expect(audioTrack.stopped).toBe(true);
    expect(videoTrack.stopped).toBe(true);
    expect(engine.getStatus()).toBe('stopped');
  });
});
