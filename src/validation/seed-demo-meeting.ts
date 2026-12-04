import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { createVinxaServer } from '../server/app.js';
import { loadServerConfig } from '../server/config.js';
import type { MeetingDto, ShareLinkResponse } from '../shared/protocol.js';

async function seedAgainstBaseUrl(baseUrl: string, displayOrigin: string) {
  const wavPath = path.resolve('fixtures/audio/two_speaker_sample.wav');
  const wavBytes = await fs.readFile(wavPath);

  const createRes = await fetch(`${baseUrl}/api/meetings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Q1 Dashboard Launch & Prototype Sync (Demo Fallback)',
      source: 'microphone',
    }),
  });
  if (!createRes.ok) {
    throw new Error(`Create meeting failed (${createRes.status}): ${await createRes.text()}`);
  }
  const created = (await createRes.json()) as MeetingDto;

  const form = new FormData();
  form.append('audio', new Blob([wavBytes], { type: 'audio/wav' }), 'two_speaker_sample.wav');
  form.append('durationMs', '20690');

  const enrichRes = await fetch(`${baseUrl}/api/meetings/${created.id}/audio`, {
    method: 'POST',
    body: form,
  });
  if (!enrichRes.ok) {
    throw new Error(`Enrichment failed (${enrichRes.status}): ${await enrichRes.text()}`);
  }
  const completed = (await enrichRes.json()) as MeetingDto;

  const shareRes = await fetch(`${baseUrl}/api/meetings/${created.id}/share`, {
    method: 'POST',
  });
  if (!shareRes.ok) {
    throw new Error(`Share link generation failed (${shareRes.status})`);
  }
  const share = (await shareRes.json()) as ShareLinkResponse;

  console.log('\n=== Real Non-Mock Demo Fallback Seeded ===');
  console.log(`Meeting ID:     ${completed.id}`);
  console.log(`Status:         ${completed.status}`);
  console.log(`Speakers:       ${completed.speakers.map((s) => s.label).join(', ')}`);
  console.log(`Segments:       ${completed.transcript.length}`);
  console.log(`Decisions:      ${completed.notes?.decisions.length ?? 0}`);
  console.log(`Action Items:   ${completed.notes?.actionItems.length ?? 0}`);
  console.log(`Owner URL:      ${displayOrigin}/meetings/${completed.id}`);
  console.log(`Share URL:      ${displayOrigin}${share.sharePath}`);
}

async function main() {
  const config = loadServerConfig();
  if (!config.geminiApiKey) {
    throw new Error('GEMINI_API_KEY is required in .env to seed a real Gemini demo meeting.');
  }

  const targetUrl = process.env.VINXA_BASE_URL?.trim();
  if (targetUrl) {
    const clean = targetUrl.replace(/\/$/, '');
    await seedAgainstBaseUrl(clean, clean);
    return;
  }

  const srv = createVinxaServer({ config });
  await new Promise<void>((res) => srv.httpServer.listen(0, '127.0.0.1', res));
  const port = (srv.httpServer.address() as AddressInfo).port;
  const ephemeralBase = `http://127.0.0.1:${port}`;
  const displayOrigin = `http://localhost:${config.port}`;

  try {
    console.log(`Seeding directly into SQLite DB at ${config.databasePath}...`);
    await seedAgainstBaseUrl(ephemeralBase, displayOrigin);
  } finally {
    await srv.close();
  }
}

main().catch((err) => {
  console.error('Demo seed failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
