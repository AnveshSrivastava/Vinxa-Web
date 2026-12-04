import fs from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CrossMeetingAskResponse, MeetingDto } from '../../shared/protocol.js';
import { createVinxaServer } from '../app.js';
import { loadServerConfig } from '../config.js';
import {
  createCrossMeetingQaService,
  CrossMeetingQaError,
  filterVerifiedCitations,
} from '../gemini/GeminiCrossMeetingQaService.js';
import type { MeetingRecordInternal } from '../store/MeetingStore.js';

function makeMeeting(id: string, title: string, segId: string, text: string): MeetingRecordInternal {
  return {
    id,
    title,
    source: 'microphone',
    language: 'en-US',
    bookmarks: [],
    status: 'completed',
    processingStage: 'done',
    processingError: null,
    retryCount: 0,
    startedAt: 1700000000000,
    endedAt: 1700000060000,
    durationMs: 60000,
    audioPath: null,
    audioMimeType: null,
    audioDeletedAt: null,
    shareToken: null,
    speakers: [{ id: 'spk_1', label: 'Speaker 1', uncertain: false }],
    liveSegments: [],
    finalSegments: [
      {
        id: segId,
        seqIndex: 1,
        startMs: 0,
        endMs: 4000,
        text,
        speakerId: 'spk_1',
        speakerUncertain: false,
        stage: 'final',
        isFinal: true,
      },
    ],
    notes: {
      summary: `Summary for ${title}`,
      keyPoints: [],
      decisions: [],
      actionItems: [],
      unresolvedIssues: [],
      modelUsed: 'gemini-3.5-flash',
      generatedAt: 1700000065000,
    },
    createdAt: 1700000000000,
    updatedAt: 1700000065000,
  };
}

describe('GeminiCrossMeetingQaService', () => {
  it('filters fabricated or out-of-scope citations, deduplicates, and hydrates verified meetingTitle', () => {
    const m1 = makeMeeting('m-1', 'Pricing Sync', 'S4', 'Annual tier will be $49 per seat.');
    const m2 = makeMeeting('m-2', 'Enterprise Review', 'S2', 'Volume discount kicks in at 100 seats.');

    const verified = filterVerifiedCitations(
      [
        { meetingId: 'm-1', segmentId: 'S4', quote: 'Annual tier will be $49 per seat.' },
        { meetingId: 'm-1', segmentId: 'S4', quote: 'Duplicate citation' },
        { meetingId: 'm-1', segmentId: 'S999', quote: 'Fake segment ID' },
        { meetingId: 'm-secret', segmentId: 'S1', quote: 'Out-of-scope meeting' },
        { meetingId: 'm-2', segmentId: 'S2', quote: '' },
      ],
      [m1, m2]
    );

    expect(verified).toEqual([
      {
        meetingId: 'm-1',
        meetingTitle: 'Pricing Sync',
        segmentId: 'S4',
        quote: 'Annual tier will be $49 per seat.',
      },
      {
        meetingId: 'm-2',
        meetingTitle: 'Enterprise Review',
        segmentId: 'S2',
        quote: 'Volume discount kicks in at 100 seats.',
      },
    ]);
  });

  it('retries transient errors and rejects auth errors cleanly', async () => {
    const m1 = makeMeeting('m-1', 'Pricing Sync', 'S4', 'Set pro plan at $49.');
    let calls = 0;

    const service = createCrossMeetingQaService({
      retryDelaysMs: [1],
      client: {
        modelName: 'gemini-3.5-flash',
        async answerQuestionJson() {
          calls++;
          if (calls === 1) {
            const err = new Error('UNAVAILABLE') as Error & { status: number };
            err.status = 503;
            throw err;
          }
          return {
            text: JSON.stringify({
              answer: 'Pro plan was set at $49.',
              citations: [
                { meetingId: 'm-1', segmentId: 'S4', quote: 'Set pro plan at $49.' },
                { meetingId: 'm-1', segmentId: 'S404', quote: 'Hallucinated' },
              ],
            }),
            modelVersion: 'gemini-3.5-flash',
          };
        },
      },
    });

    const result = await service.answerQuestion('What did we decide on pricing?', [m1]);
    expect(calls).toBe(2);
    expect(result.searchedMeetingCount).toBe(1);
    expect(result.citations).toEqual([
      {
        meetingId: 'm-1',
        meetingTitle: 'Pricing Sync',
        segmentId: 'S4',
        quote: 'Set pro plan at $49.',
      },
    ]);

    const authFailService = createCrossMeetingQaService({
      retryDelaysMs: [1],
      client: {
        modelName: 'gemini-3.5-flash',
        async answerQuestionJson() {
          const err = new Error('Forbidden') as Error & { status: number };
          err.status = 403;
          throw err;
        },
      },
    });
    await expect(authFailService.answerQuestion('Any updates?', [m1])).rejects.toMatchObject({
      name: 'CrossMeetingQaError',
      code: 'AUTH_ERROR',
    } satisfies Partial<CrossMeetingQaError>);
  });
});

describe('POST /api/meetings/ask privacy and route integration', () => {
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

  it('keeps GET /api/meetings disabled (404), scopes Q&A strictly to requested SQLite IDs, and verifies citations', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vinxa-p11-qa-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'vinxa.db');

    const askSpy = vi.fn(async (prompt: string) => {
      // Prompt must only receive requested meetings, never unscoped ones
      expect(prompt).toContain('Pricing Alignment');
      expect(prompt).not.toContain('Confidential Exec Meeting');
      return {
        text: JSON.stringify({
          answer: 'The team finalized $49/month per seat.',
          citations: [
            { meetingId: 'MISSING', segmentId: 'S4', quote: 'Fake meeting' },
            {
              meetingId: prompt.match(/MEETING id="([^"]+)" title="Pricing Alignment"/)?.[1] ?? '',
              segmentId: 'S4',
              quote: 'Set annual billing at $49 per seat.',
            },
            {
              meetingId: prompt.match(/MEETING id="([^"]+)" title="Pricing Alignment"/)?.[1] ?? '',
              segmentId: 'S99',
              quote: 'Nonexistent segment',
            },
          ],
        }),
        modelVersion: 'gemini-3.5-flash',
      };
    });

    const srv = createVinxaServer({
      config: { ...loadServerConfig(), databasePath: dbPath, tempAudioDir: path.join(dir, 'tmp') },
      sessionFactory: null,
      batchService: null,
      intelligenceService: null,
      crossMeetingQaService: createCrossMeetingQaService({
        retryDelaysMs: [],
        client: {
          modelName: 'gemini-3.5-flash',
          answerQuestionJson: askSpy,
        },
      }),
    });
    closeServer = srv.close;

    await new Promise<void>((res) => srv.httpServer.listen(0, '127.0.0.1', res));
    const port = (srv.httpServer.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    // 1. Global GET /api/meetings remains strictly disabled
    const listRes = await fetch(`${base}/api/meetings`);
    expect(listRes.status).toBe(404);

    // Seed two meetings: one included in client scope, one NOT included
    const pricing = (await (
      await fetch(`${base}/api/meetings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Pricing Alignment', source: 'microphone' }),
      })
    ).json()) as MeetingDto;

    await srv.store.applyBatchEnrichment(pricing.id, {
      speakers: [{ id: 'spk_1', label: 'Speaker 1', uncertain: false }],
      finalSegments: [
        {
          id: 'S4',
          seqIndex: 4,
          startMs: 8000,
          endMs: 12000,
          text: 'Set annual billing at $49 per seat.',
          speakerId: 'spk_1',
          speakerUncertain: false,
          stage: 'final',
          isFinal: true,
        },
      ],
      audioDeletedAt: Date.now(),
    });

    await fetch(`${base}/api/meetings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Confidential Exec Meeting', source: 'microphone' }),
    });

    // 2. Reject invalid payloads / unknown-only meetingIds
    const badQ = await fetch(`${base}/api/meetings/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: '?', meetingIds: [pricing.id] }),
    });
    expect(badQ.status).toBe(400);

    const unknownOnly = await fetch(`${base}/api/meetings/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'What pricing did we pick?', meetingIds: ['does-not-exist'] }),
    });
    expect(unknownOnly.status).toBe(400);

    // 3. Valid scoped request returns grounded answer + verified citation with SQLite title
    const askRes = await fetch(`${base}/api/meetings/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: 'What did we decide on pricing?',
        meetingIds: [pricing.id, 'nonexistent-ignored'],
      }),
    });
    expect(askRes.status).toBe(200);
    const body = (await askRes.json()) as CrossMeetingAskResponse;
    expect(body.searchedMeetingCount).toBe(1);
    expect(body.answer).toContain('$49');
    expect(body.citations).toEqual([
      {
        meetingId: pricing.id,
        meetingTitle: 'Pricing Alignment',
        segmentId: 'S4',
        quote: 'Set annual billing at $49 per seat.',
      },
    ]);
  });
});
