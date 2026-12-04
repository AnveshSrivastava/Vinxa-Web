import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createVinxaServer } from '../server/app.js';
import { loadServerConfig } from '../server/config.js';
import type { MeetingDto } from '../shared/protocol.js';

async function testFileUpload(baseUrl: string, filePath: string, mimeType: string) {
  const createRes = await fetch(`${baseUrl}/api/meetings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: `Batch Check (${path.basename(filePath)})`, source: 'microphone' }),
  });
  const created = (await createRes.json()) as MeetingDto;

  const bytes = await fs.readFile(filePath);
  const form = new FormData();
  form.append('audio', new Blob([bytes], { type: mimeType }), path.basename(filePath));
  form.append('durationMs', '20000');

  const t0 = Date.now();
  const uploadRes = await fetch(`${baseUrl}/api/meetings/${created.id}/audio`, {
    method: 'POST',
    body: form,
  });
  const latencyMs = Date.now() - t0;

  if (!uploadRes.ok) {
    const errBody = await uploadRes.text();
    throw new Error(`Upload failed (${uploadRes.status}): ${errBody}`);
  }

  const completed = (await uploadRes.json()) as MeetingDto;
  console.log(`\n=== Enrichment Result for ${path.basename(filePath)} (${mimeType}) ===`);
  console.log(`Status: ${completed.status} | Latency: ${latencyMs} ms | audioDeletedAt: ${completed.audioDeletedAt}`);
  console.log(`Speakers:`, completed.speakers);
  console.log(`Segments (${completed.transcript.length}):`);
  for (const s of completed.transcript) {
    console.log(`  ${s.id} [${s.startMs}ms->${s.endMs}ms] ${s.speakerLabel} (uncertain=${s.speakerUncertain}): ${s.text}`);
  }
}

async function main() {
  const config = loadServerConfig();
  if (!config.geminiApiKey) {
    throw new Error('GEMINI_API_KEY is not set in .env');
  }

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vinxa-p4-real-'));
  const srv = createVinxaServer({ config: { ...config, tempAudioDir: tempDir, databasePath: ':memory:' } });
  await new Promise<void>((res) => srv.httpServer.listen(0, '127.0.0.1', res));
  const port = (srv.httpServer.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await testFileUpload(baseUrl, path.resolve('fixtures/audio/two_speaker_sample.wav'), 'audio/wav');

    const remainingFiles = await fs.readdir(tempDir);
    console.log(`\nRemaining temp files in ${tempDir}: ${remainingFiles.length}`);
    if (remainingFiles.length !== 0) {
      throw new Error('Expected temporary audio file to be deleted after successful processing');
    }
  } finally {
    await srv.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Phase 4 enrichment validation failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
