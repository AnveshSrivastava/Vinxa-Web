import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SqliteMeetingStore } from '../store/SqliteMeetingStore.js';

describe('SqliteMeetingStore', () => {
  const tempDirs: string[] = [];

  async function makeDbPath(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vinxa-sqlite-'));
    tempDirs.push(dir);
    return path.join(dir, 'test.db');
  }

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('persists meetings, speakers, segments, insights, and share tokens across store restarts', async () => {
    const dbPath = await makeDbPath();

    const store1 = new SqliteMeetingStore(dbPath);
    const m1 = await store1.createMeeting({ title: 'Architecture Sync', source: 'microphone' });
    const m2 = await store1.createMeeting({ title: 'Design Review', source: 'tab' });

    await store1.upsertLiveSegment(m1.id, {
      id: 'S1',
      seqIndex: 1,
      startMs: 0,
      endMs: 1200,
      text: 'Live draft one',
      isFinal: true,
    });
    await store1.upsertLiveSegment(m2.id, {
      id: 'S1',
      seqIndex: 1,
      startMs: 0,
      endMs: 900,
      text: 'Other meeting S1',
      isFinal: true,
    });

    await store1.markProcessingStarted(m1.id, {
      stage: 'batch_transcribing',
      durationMs: 12_500,
    });

    await store1.applyBatchEnrichment(m1.id, {
      speakers: [
        { id: `${m1.id}_spk_1`, label: 'Speaker 1', uncertain: false },
        { id: `${m1.id}_spk_2`, label: 'Speaker 2', uncertain: false },
      ],
      finalSegments: [
        {
          id: 'S1',
          seqIndex: 1,
          startMs: 0,
          endMs: 3000,
          text: 'Ship dashboard Friday.',
          speakerId: `${m1.id}_spk_1`,
          speakerLabel: 'Speaker 1',
          speakerUncertain: false,
          stage: 'final',
          isFinal: true,
        },
      ],
      audioDeletedAt: 1_700_000_000_000,
    });

    await store1.saveInsights(m1.id, {
      summary: 'Dashboard launches Friday.',
      keyPoints: ['Friday launch confirmed'],
      decisions: [
        {
          id: 'dec-1',
          title: 'Launch Friday',
          description: 'Ship dashboard on Friday.',
          evidenceSegmentIds: ['S1'],
          verified: true,
        },
      ],
      actionItems: [],
      unresolvedIssues: [],
      modelUsed: 'gemini-3.5-flash',
      generatedAt: 1_700_000_001_000,
    });

    const token1 = await store1.generateShareToken(m1.id);
    const token2 = await store1.generateShareToken(m2.id);
    expect(token1).toBeTruthy();
    expect(token2).toBeTruthy();
    expect(token1).not.toBe(token2);
    expect(token1!.length).toBeGreaterThanOrEqual(32);

    // Close DB and reopen fresh instance simulating server restart
    store1.close();

    const store2 = new SqliteMeetingStore(dbPath);
    const reloaded = await store2.getMeeting(m1.id);
    const byToken = await store2.getByShareToken(token1!);
    const otherMeeting = await store2.getMeeting(m2.id);

    expect(reloaded).not.toBeNull();
    expect(reloaded!.title).toBe('Architecture Sync');
    expect(reloaded!.durationMs).toBe(12_500);
    expect(reloaded!.status).toBe('completed');
    expect(reloaded!.audioDeletedAt).toBe(1_700_000_000_000);
    expect(reloaded!.speakers).toHaveLength(2);
    expect(reloaded!.finalSegments).toHaveLength(1);
    expect(reloaded!.liveSegments).toHaveLength(1);
    expect(reloaded!.notes?.summary).toBe('Dashboard launches Friday.');
    expect(reloaded!.shareToken).toBe(token1);

    expect(byToken?.id).toBe(m1.id);
    expect(otherMeeting?.liveSegments[0].text).toBe('Other meeting S1');

    // Idempotent insights replacement
    await store2.saveInsights(m1.id, {
      summary: 'Updated summary.',
      keyPoints: ['Updated point'],
      decisions: [],
      actionItems: [],
      unresolvedIssues: [],
      modelUsed: 'gemini-3.5-flash',
      generatedAt: 1_700_000_002_000,
    });
    const reanalyzed = await store2.getMeeting(m1.id);
    expect(reanalyzed?.notes?.summary).toBe('Updated summary.');
    expect(reanalyzed?.notes?.decisions).toHaveLength(0);

    store2.close();
  });
});
