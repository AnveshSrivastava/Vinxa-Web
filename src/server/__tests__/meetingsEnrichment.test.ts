import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { MeetingDto } from '../../shared/protocol.js';
import { createVinxaServer } from '../app.js';
import { loadServerConfig } from '../config.js';
import type { BatchTranscriptionService } from '../gemini/GeminiBatchTranscriptionService.js';

describe('meetings audio upload, fallback, retry & temp audio cleanup', () => {
  const tempDirs: string[] = [];
  let closeServer: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (closeServer) {
      await closeServer();
      closeServer = null;
    }
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('preserves live transcript and temp audio on failure, then deletes temp audio on retry success', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vinxa-enrichment-'));
    tempDirs.push(tempDir);

    let shouldFail = true;
    const batchService: BatchTranscriptionService = {
      async transcribeFile() {
        if (shouldFail) {
          throw new Error('Simulated 503 batch outage');
        }
        return [
          {
            speakerLabel: 'spk:0',
            text: 'Welcome everyone.',
            words: [{ startOffset: '0s', endOffset: '1.1s' }],
          },
          {
            speakerLabel: 'spk:1',
            text: 'Ready to review.',
            words: [{ startOffset: '1.5s', endOffset: '2.6s' }],
          },
        ];
      },
    };

    const srv = createVinxaServer({
      config: { ...loadServerConfig(), tempAudioDir: tempDir, databasePath: ':memory:' },
      batchService,
      intelligenceService: null,
      sessionFactory: null,
    });
    closeServer = srv.close;

    await new Promise<void>((res) => srv.httpServer.listen(0, '127.0.0.1', res));
    const port = (srv.httpServer.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Create meeting and simulate committed Stage 1 live segment
    const createRes = await fetch(`${baseUrl}/api/meetings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Enrichment Test', source: 'microphone' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as MeetingDto;

    await srv.store.upsertLiveSegment(created.id, {
      id: 'S1',
      seqIndex: 1,
      startMs: 0,
      endMs: 1200,
      text: 'Welcome everyone live fallback.',
      isFinal: true,
    });

    // 2. Upload audio while batch service fails
    const form = new FormData();
    form.append('audio', new Blob([new Uint8Array(1024).fill(7)], { type: 'audio/webm' }), 'test.webm');
    form.append('durationMs', '2600');

    const failRes = await fetch(`${baseUrl}/api/meetings/${created.id}/audio`, {
      method: 'POST',
      body: form,
    });
    expect(failRes.status).toBe(502);
    const failBody = (await failRes.json()) as { error: string; meeting: MeetingDto };

    expect(failBody.meeting.status).toBe('partial');
    expect(failBody.meeting.canRetry).toBe(true);
    expect(failBody.meeting.transcript).toHaveLength(1);
    expect(failBody.meeting.transcript[0].text).toBe('Welcome everyone live fallback.');
    expect(failBody.meeting.audioDeletedAt).toBeNull();

    // Temp audio file MUST still exist on disk for retry
    const filesDuringFailure = await fs.readdir(tempDir);
    expect(filesDuringFailure).toHaveLength(1);

    // 3. Retry succeeds -> final speaker-labeled transcript replaces active view & temp audio deleted
    shouldFail = false;
    const retryRes = await fetch(`${baseUrl}/api/meetings/${created.id}/retry`, {
      method: 'POST',
    });
    expect(retryRes.status).toBe(200);
    const completed = (await retryRes.json()) as MeetingDto;

    expect(completed.status).toBe('completed');
    expect(completed.retryCount).toBe(1);
    expect(completed.canRetry).toBe(false);
    expect(completed.audioDeletedAt).not.toBeNull();
    expect(completed.speakers.map((s) => s.label)).toEqual(['Speaker 1', 'Speaker 2']);
    expect(completed.transcript.map((s) => `${s.id}:${s.speakerLabel}:${s.text}`)).toEqual([
      'S1:Speaker 1:Welcome everyone.',
      'S2:Speaker 2:Ready to review.',
    ]);
    expect(completed.liveFallbackSegments).toHaveLength(1);

    const filesAfterSuccess = await fs.readdir(tempDir);
    expect(filesAfterSuccess).toHaveLength(0);
  });
});
