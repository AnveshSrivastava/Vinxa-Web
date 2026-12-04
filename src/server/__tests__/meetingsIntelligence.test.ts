import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { MeetingDto } from '../../shared/protocol.js';
import { createVinxaServer } from '../app.js';
import { loadServerConfig } from '../config.js';
import type { BatchTranscriptionService } from '../gemini/GeminiBatchTranscriptionService.js';
import type { IntelligenceService } from '../gemini/GeminiIntelligenceService.js';

describe('meetings intelligence pipeline & idempotent reanalysis', () => {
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

  it('preserves finalized transcript when Stage 3 fails, then generates/replaces notes idempotently on analyze', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vinxa-intel-'));
    tempDirs.push(tempDir);

    const batchService: BatchTranscriptionService = {
      async transcribeFile() {
        return [
          {
            speakerLabel: 'spk:0',
            text: 'Proceed with redesigned dashboard on Friday.',
            words: [{ startOffset: '0s', endOffset: '2s' }],
          },
          {
            speakerLabel: 'spk:1',
            text: 'Rahul will prepare the prototype by Wednesday.',
            words: [{ startOffset: '2.5s', endOffset: '4.5s' }],
          },
        ];
      },
    };

    let failIntelligence = true;
    let analyzeRuns = 0;
    const intelligenceService: IntelligenceService = {
      async generateNotes(segments) {
        analyzeRuns++;
        if (failIntelligence) {
          throw new Error('Simulated Stage 3 outage');
        }
        return {
          summary: `Run #${analyzeRuns}: Dashboard ships Friday.`,
          keyPoints: ['Dashboard approved'],
          decisions: [
            {
              id: 'dec-1',
              title: 'Ship redesigned dashboard',
              description: 'Agreed to launch on Friday.',
              evidenceSegmentIds: [segments[0].id],
              verified: true,
            },
          ],
          actionItems: [
            {
              id: 'act-1',
              task: 'Prepare prototype',
              assignee: 'Rahul',
              deadline: 'Wednesday',
              evidenceSegmentIds: [segments[1].id],
              status: 'pending',
              verified: true,
            },
          ],
          unresolvedIssues: [],
          modelUsed: 'gemini-3.5-flash',
          generatedAt: Date.now(),
        };
      },
    };

    const srv = createVinxaServer({
      config: { ...loadServerConfig(), tempAudioDir: tempDir, databasePath: ':memory:' },
      batchService,
      intelligenceService,
      sessionFactory: null,
    });
    closeServer = srv.close;

    await new Promise<void>((res) => srv.httpServer.listen(0, '127.0.0.1', res));
    const port = (srv.httpServer.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const created = (await (
      await fetch(`${baseUrl}/api/meetings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Stage 3 Test', source: 'microphone' }),
      })
    ).json()) as MeetingDto;

    // 1. Upload audio: Stage 2 succeeds (deletes temp audio), Stage 3 fails -> partial with transcript intact
    const form = new FormData();
    form.append('audio', new Blob([new Uint8Array(1024).fill(3)], { type: 'audio/webm' }), 'ok.webm');
    const uploadRes = await fetch(`${baseUrl}/api/meetings/${created.id}/audio`, {
      method: 'POST',
      body: form,
    });
    expect(uploadRes.status).toBe(502);
    const partialBody = (await uploadRes.json()) as { error: string; meeting: MeetingDto };

    expect(partialBody.meeting.status).toBe('partial');
    expect(partialBody.meeting.transcript).toHaveLength(2);
    expect(partialBody.meeting.speakers.map((s) => s.label)).toEqual(['Speaker 1', 'Speaker 2']);
    expect(partialBody.meeting.audioDeletedAt).not.toBeNull();
    expect(partialBody.meeting.notes).toBeNull();
    expect(partialBody.meeting.canAnalyze).toBe(true);

    // 2. Retry Stage 3 via /analyze -> succeeds
    failIntelligence = false;
    const analyzeRes1 = await fetch(`${baseUrl}/api/meetings/${created.id}/analyze`, {
      method: 'POST',
    });
    expect(analyzeRes1.status).toBe(200);
    const done1 = (await analyzeRes1.json()) as MeetingDto;

    expect(done1.status).toBe('completed');
    expect(done1.notes?.summary).toContain('Run #2');
    expect(done1.notes?.decisions).toHaveLength(1);
    expect(done1.notes?.actionItems).toHaveLength(1);

    // 3. Re-run /analyze -> idempotent replacement, zero duplicate items
    const analyzeRes2 = await fetch(`${baseUrl}/api/meetings/${created.id}/analyze`, {
      method: 'POST',
    });
    expect(analyzeRes2.status).toBe(200);
    const done2 = (await analyzeRes2.json()) as MeetingDto;

    expect(done2.notes?.summary).toContain('Run #3');
    expect(done2.notes?.decisions).toHaveLength(1);
    expect(done2.notes?.actionItems).toHaveLength(1);
  });
});
