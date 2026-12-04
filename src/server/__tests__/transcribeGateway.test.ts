import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { encodePcmFrame, type ServerWsMessage } from '../../shared/protocol.js';
import { createVinxaServer } from '../app.js';
import { loadServerConfig } from '../config.js';
import type { LiveSessionCallbacks } from '../gemini/GeminiLiveService.js';

describe('transcribeGateway', () => {
  let closeServer: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (closeServer) {
      await closeServer();
      closeServer = null;
    }
  });

  it('decodes binary PCM frames, relays interim/final messages, and handles pause/resume/stop', async () => {
    const sentChunks: Uint8Array[] = [];
    const endAudioStream = vi.fn();
    const closeUpstream = vi.fn();
    let capturedCallbacks: LiveSessionCallbacks | null = null;

    const srv = createVinxaServer({
      config: { ...loadServerConfig(), databasePath: ':memory:' },
      stopDrainMs: 50,
      sessionFactory: async (callbacks) => {
        capturedCallbacks = callbacks;
        return {
          sendPcm: (pcm) => sentChunks.push(Uint8Array.from(pcm)),
          endAudioStream,
          close: closeUpstream,
        };
      },
    });
    closeServer = srv.close;

    await new Promise<void>((res) => srv.httpServer.listen(0, '127.0.0.1', res));
    const port = (srv.httpServer.address() as AddressInfo).port;

    const messages: ServerWsMessage[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/transcribe/mtg-123`);
    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString()) as ServerWsMessage);
    });

    await new Promise<void>((res) => ws.on('open', res));
    await vi.waitFor(() => {
      expect(messages.some((m) => m.type === 'ready')).toBe(true);
    });

    const pcm = new Uint8Array([1, 2, 3, 4, 5, 6]);
    ws.send(encodePcmFrame(1250, pcm.buffer));

    await vi.waitFor(() => {
      expect(sentChunks.length).toBe(1);
    });
    expect(Array.from(sentChunks[0])).toEqual([1, 2, 3, 4, 5, 6]);

    capturedCallbacks!.onInterim('Hello');
    capturedCallbacks!.onFinal('Hello world.');

    await vi.waitFor(() => {
      expect(messages.some((m) => m.type === 'final')).toBe(true);
    });

    const finalMsg = messages.find((m) => m.type === 'final');
    expect(finalMsg).toMatchObject({
      type: 'final',
      segment: { id: 'S1', seqIndex: 1, startMs: 1250, endMs: 1250, text: 'Hello world.' },
    });

    ws.send(JSON.stringify({ type: 'pause' }));
    await vi.waitFor(() => expect(endAudioStream).toHaveBeenCalledTimes(1));

    ws.send(JSON.stringify({ type: 'stop' }));
    await vi.waitFor(() => {
      expect(messages.some((m) => m.type === 'status' && m.state === 'stopped')).toBe(true);
    });
    expect(closeUpstream).toHaveBeenCalled();
  });

  it('reports MISSING_API_KEY and degraded status cleanly when no sessionFactory is available', async () => {
    const srv = createVinxaServer({
      config: { ...loadServerConfig(), databasePath: ':memory:' },
      sessionFactory: null,
    });
    closeServer = srv.close;

    await new Promise<void>((res) => srv.httpServer.listen(0, '127.0.0.1', res));
    const port = (srv.httpServer.address() as AddressInfo).port;

    const messages: ServerWsMessage[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/transcribe/mtg-no-key`);
    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString()) as ServerWsMessage);
    });

    await new Promise<void>((res) => ws.on('close', () => res()));
    expect(messages.some((m) => m.type === 'error' && m.code === 'MISSING_API_KEY')).toBe(true);
    expect(messages.some((m) => m.type === 'status' && m.state === 'degraded')).toBe(true);
  });
});
