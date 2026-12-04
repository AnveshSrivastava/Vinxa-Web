import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findNearestSegmentId,
  type MeetingBookmark,
  type MeetingDto,
  type MeetingLanguage,
  type ShareLinkResponse,
  type SharedMeetingDto,
  type TranscriptSegment,
} from '../../shared/protocol.js';
import { createVinxaServer } from '../app.js';
import { loadServerConfig } from '../config.js';
import {
  createBatchTranscriptionService,
  type GeminiBatchClientLike,
} from '../gemini/GeminiBatchTranscriptionService.js';
import { buildIntelligencePrompt } from '../gemini/GeminiIntelligenceService.js';

function makeSeg(id: string, startMs: number, endMs: number): TranscriptSegment {
  return {
    id,
    seqIndex: Number(id.slice(1)),
    startMs,
    endMs,
    text: `Text for ${id}`,
    speakerId: 'spk_1',
    speakerLabel: 'Speaker 1',
    speakerUncertain: false,
    stage: 'final',
    isFinal: true,
  };
}

describe('findNearestSegmentId', () => {
  it('resolves exact matches, silence gaps, boundary timestamps, and empty lists', () => {
    expect(findNearestSegmentId([], 1000)).toBeNull();

    const segs = [makeSeg('S1', 1000, 3000), makeSeg('S2', 6000, 9000), makeSeg('S3', 10000, 12000)];
    expect(findNearestSegmentId(segs, 500)).toBe('S1'); // before first
    expect(findNearestSegmentId(segs, 2500)).toBe('S1'); // inside S1
    expect(findNearestSegmentId(segs, 4000)).toBe('S1'); // gap closer to S1 (1000ms vs 2000ms)
    expect(findNearestSegmentId(segs, 5200)).toBe('S2'); // gap closer to S2 (800ms vs 2200ms)
    expect(findNearestSegmentId(segs, 15000)).toBe('S3'); // after last
  });
});

describe('Phase 9 bookmarks & multi-language routes + service propagation', () => {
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

  it('forwards language options into GeminiBatchTranscriptionService and GeminiIntelligenceService', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vinxa-p9-svc-'));
    tempDirs.push(dir);
    const audioFile = path.join(dir, 'sample.webm');
    await fs.writeFile(audioFile, Buffer.alloc(1024, 1));

    const transcribeUploadedFile = vi.fn(async () => [{ speakerLabel: 'spk:0', text: 'Hola' }]);
    const client: GeminiBatchClientLike = {
      uploadFile: vi.fn(async () => ({ name: 'files/1', uri: 'https://example.com/1' })),
      deleteFile: vi.fn(async () => {}),
      transcribeUploadedFile,
    };

    const batchSvc = createBatchTranscriptionService({ client, retryDelaysMs: [1] });
    await batchSvc.transcribeFile(audioFile, 'audio/webm', { language: 'es-ES' });
    expect(transcribeUploadedFile).toHaveBeenCalledWith(
      'https://example.com/1',
      'audio/webm',
      { language: 'es-ES' }
    );

    const promptAuto = buildIntelligencePrompt([makeSeg('S1', 0, 1000)], 'auto');
    expect(promptAuto).not.toContain('LANGUAGE CONTEXT:');

    const promptHindi = buildIntelligencePrompt([makeSeg('S1', 0, 1000)], 'hi-IN');
    expect(promptHindi).toContain('LANGUAGE CONTEXT: Primary meeting language is Hindi (hi-IN).');
  });

  it('persists language + bookmarks across restarts and exposes them read-only via /api/share/:token', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vinxa-p9-routes-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'vinxa.db');
    const tempAudioDir = path.join(dir, 'temp');

    const observedBatchLangs: Array<MeetingLanguage | undefined> = [];
    const observedIntelLangs: Array<MeetingLanguage | undefined> = [];

    const srv1 = createVinxaServer({
      config: { ...loadServerConfig(), databasePath: dbPath, tempAudioDir },
      sessionFactory: null,
      batchService: {
        async transcribeFile(_path, _mime, opts) {
          observedBatchLangs.push(opts?.language);
          return [
            { speakerLabel: 'spk:0', text: 'First turn.', words: [{ startOffset: '0s', endOffset: '2s' }] },
            { speakerLabel: 'spk:1', text: 'Second turn.', words: [{ startOffset: '5s', endOffset: '8s' }] },
          ];
        },
      },
      intelligenceService: {
        async generateNotes(segments, opts) {
          observedIntelLangs.push(opts?.language);
          return {
            summary: 'Multilingual test summary.',
            keyPoints: ['Point 1'],
            decisions: [
              {
                id: 'dec-1',
                title: 'Confirmed',
                description: 'Agreed.',
                evidenceSegmentIds: [segments[0].id],
                verified: true,
              },
            ],
            actionItems: [],
            unresolvedIssues: [],
            modelUsed: 'gemini-3.5-flash',
            generatedAt: Date.now(),
          };
        },
      },
    });
    closeServer = srv1.close;

    await new Promise<void>((res) => srv1.httpServer.listen(0, '127.0.0.1', res));
    const port1 = (srv1.httpServer.address() as AddressInfo).port;
    const base1 = `http://127.0.0.1:${port1}`;

    // Reject invalid language
    const invalidLangRes = await fetch(`${base1}/api/meetings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Bad Lang', source: 'microphone', language: 'xx-YY' }),
    });
    expect(invalidLangRes.status).toBe(400);

    // Create Hindi meeting
    const createRes = await fetch(`${base1}/api/meetings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Hindi Product Call', source: 'combined', language: 'hi-IN' }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as MeetingDto;
    expect(created.language).toBe('hi-IN');
    expect(created.bookmarks).toEqual([]);

    // Add two bookmarks (custom label + default fallback label) & test invalid payload
    const badBmRes = await fetch(`${base1}/api/meetings/${created.id}/bookmarks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timestampMs: -10, label: 'Invalid' }),
    });
    expect(badBmRes.status).toBe(400);

    const bm1 = (await (
      await fetch(`${base1}/api/meetings/${created.id}/bookmarks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timestampMs: 1200, label: 'Intro Decision' }),
      })
    ).json()) as MeetingBookmark;
    expect(bm1.label).toBe('Intro Decision');

    const bm2 = (await (
      await fetch(`${base1}/api/meetings/${created.id}/bookmarks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timestampMs: 6500, label: '   ' }),
      })
    ).json()) as MeetingBookmark;
    expect(bm2.label).toBe('Bookmark 2');

    // Upload audio -> verify language propagated to Stage 2 & Stage 3
    const form = new FormData();
    form.append('audio', new Blob([new Uint8Array(1024).fill(5)], { type: 'audio/webm' }), 'call.webm');
    const enrichRes = await fetch(`${base1}/api/meetings/${created.id}/audio`, {
      method: 'POST',
      body: form,
    });
    expect(enrichRes.status).toBe(200);
    expect(observedBatchLangs).toEqual(['hi-IN']);
    expect(observedIntelLangs).toEqual(['hi-IN']);

    const { shareToken } = (await (
      await fetch(`${base1}/api/meetings/${created.id}/share`, { method: 'POST' })
    ).json()) as ShareLinkResponse;

    // Restart server against same SQLite file
    await srv1.close();
    closeServer = null;

    const srv2 = createVinxaServer({
      config: { ...loadServerConfig(), databasePath: dbPath, tempAudioDir },
      sessionFactory: null,
      batchService: null,
      intelligenceService: null,
    });
    closeServer = srv2.close;

    await new Promise<void>((res) => srv2.httpServer.listen(0, '127.0.0.1', res));
    const port2 = (srv2.httpServer.address() as AddressInfo).port;
    const base2 = `http://127.0.0.1:${port2}`;

    const ownerDto = (await (await fetch(`${base2}/api/meetings/${created.id}`)).json()) as MeetingDto;
    expect(ownerDto.language).toBe('hi-IN');
    expect(ownerDto.bookmarks.map((b) => b.label)).toEqual(['Intro Decision', 'Bookmark 2']);

    const sharedDto = (await (
      await fetch(`${base2}/api/share/${shareToken}`)
    ).json()) as SharedMeetingDto;
    expect(sharedDto.language).toBe('hi-IN');
    expect(sharedDto.bookmarks.map((b) => b.label)).toEqual(['Intro Decision', 'Bookmark 2']);

    // Ensure share route cannot accept bookmark mutations
    const mutShareBm = await fetch(`${base2}/api/share/${shareToken}/bookmarks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timestampMs: 100, label: 'Hack' }),
    });
    expect(mutShareBm.status).toBe(404);
  });
});
