import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveTranscriptionClient, type WebSocketLike } from '../LiveTranscriptionClient.js';

class FakeSocket implements WebSocketLike {
  readyState = 0; // CONNECTING
  binaryType = 'blob';
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  onclose: ((ev: { code?: number; reason?: string }) => void) | null = null;
  sent: Array<string | ArrayBuffer> = [];

  open() {
    this.readyState = 1;
    this.onopen?.({});
  }

  emitServerMessage(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }

  triggerClose(code = 1006, reason = 'drop') {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  send(data: string | ArrayBuffer) {
    this.sent.push(data);
  }

  close(code = 1000, reason = 'normal') {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
}

describe('LiveTranscriptionClient', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends clock-tagged PCM frames and replaces updated segments cleanly', () => {
    let socket!: FakeSocket;
    const states: string[] = [];
    const latestSegments: Array<{ id: string; text: string }> = [];

    const client = new LiveTranscriptionClient(
      'mtg-1',
      {
        onStateChange: (s) => states.push(s),
        onSegmentsChange: (segs) => {
          latestSegments.splice(0, latestSegments.length, ...segs.map((s) => ({ id: s.id, text: s.text })));
        },
      },
      {
        wsBaseUrl: 'ws://localhost:3001',
        createWebSocket: () => {
          socket = new FakeSocket();
          return socket;
        },
      }
    );

    client.connect();
    socket.open();
    expect(client.getState()).toBe('connected');

    const pcm = new Uint8Array([10, 20, 30, 40]).buffer;
    client.sendPcmChunk(pcm, 2500);
    expect(socket.sent.length).toBe(1);
    const sentView = new DataView(socket.sent[0] as ArrayBuffer);
    expect(sentView.getUint32(0, true)).toBe(2500);

    socket.emitServerMessage({
      type: 'final',
      segment: { id: 'S1', seqIndex: 1, startMs: 100, endMs: 1000, text: 'Launch Friday', isFinal: true },
    });
    socket.emitServerMessage({
      type: 'final',
      replacedSegmentId: 'S1',
      segment: { id: 'S1', seqIndex: 1, startMs: 100, endMs: 1500, text: 'Launch Wednesday', isFinal: true },
    });

    expect(latestSegments).toEqual([{ id: 'S1', text: 'Launch Wednesday' }]);
  });

  it('reconnects up to limit then degrades gracefully without throwing on sendPcmChunk', () => {
    const sockets: FakeSocket[] = [];
    const client = new LiveTranscriptionClient(
      'mtg-drop',
      {},
      {
        wsBaseUrl: 'ws://localhost:3001',
        maxReconnectAttempts: 2,
        baseReconnectDelayMs: 100,
        createWebSocket: () => {
          const s = new FakeSocket();
          sockets.push(s);
          return s;
        },
      }
    );

    client.connect();
    sockets[0].open();
    sockets[0].triggerClose(1006, 'network lost');
    expect(client.getState()).toBe('reconnecting');

    // Sending PCM while disconnected must never throw
    expect(() => client.sendPcmChunk(new ArrayBuffer(3200), 1000)).not.toThrow();

    vi.advanceTimersByTime(100);
    expect(sockets.length).toBe(2);
    sockets[1].triggerClose(1006, 'network lost');

    vi.advanceTimersByTime(200);
    expect(sockets.length).toBe(3);
    sockets[2].triggerClose(1006, 'network lost');

    expect(client.getState()).toBe('degraded');
    expect(() => client.sendPcmChunk(new ArrayBuffer(3200), 2000)).not.toThrow();
  });
});
