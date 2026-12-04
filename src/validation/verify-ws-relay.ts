import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createVinxaServer } from '../server/app.js';
import { loadServerConfig } from '../server/config.js';
import { encodePcmFrame, type ServerWsMessage } from '../shared/protocol.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const config = loadServerConfig();
  if (!config.geminiApiKey) {
    throw new Error('GEMINI_API_KEY is not set in .env');
  }

  const srv = createVinxaServer({ config, stopDrainMs: 2500 });
  await new Promise<void>((res) => srv.httpServer.listen(0, '127.0.0.1', res));
  const port = (srv.httpServer.address() as AddressInfo).port;
  console.log(`Test WS relay server listening on 127.0.0.1:${port}`);

  try {
    const pcmBuffer = await fs.readFile(path.resolve('fixtures/audio/speech_sample.pcm'));
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/transcribe/phase3-relay-test`);

    const messages: ServerWsMessage[] = [];
    let readyReceived = false;
    let closedResolve!: () => void;
    const closed = new Promise<void>((r) => (closedResolve = r));

    ws.on('message', (data) => {
      const msg = JSON.parse(data.toString()) as ServerWsMessage;
      messages.push(msg);
      if (msg.type === 'ready') {
        readyReceived = true;
      }
    });

    ws.on('close', () => closedResolve());

    await new Promise<void>((res, rej) => {
      ws.on('open', res);
      ws.on('error', rej);
    });

    const chunkSize = 3200; // 100ms at 16kHz 16-bit mono
    let elapsedMs = 0;
    for (let offset = 0; offset < pcmBuffer.length; offset += chunkSize) {
      const slice = pcmBuffer.subarray(offset, offset + chunkSize);
      const ab = slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength);
      ws.send(encodePcmFrame(elapsedMs, ab));
      elapsedMs += 100;
      await sleep(100);
    }

    ws.send(JSON.stringify({ type: 'stop' }));
    await Promise.race([closed, sleep(5000)]);

    const interims = messages.filter((m) => m.type === 'interim');
    const finals = messages.filter((m) => m.type === 'final');
    const errors = messages.filter((m) => m.type === 'error');

    console.log(`readyReceived: ${readyReceived}`);
    console.log(`interim count: ${interims.length}`);
    console.log(`final count:   ${finals.length}`);
    console.log(`finals:`, JSON.stringify(finals, null, 2));
    if (errors.length > 0) {
      console.log(`errors:`, JSON.stringify(errors, null, 2));
    }

    if (!readyReceived || interims.length === 0 || finals.length === 0) {
      throw new Error('Relay integration test did not receive expected ready/interim/final events');
    }
    console.log('PASS: Real Gemini Live WebSocket relay integration succeeded.');
  } finally {
    await srv.close();
  }
}

main().catch((err) => {
  console.error('WS relay test failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
