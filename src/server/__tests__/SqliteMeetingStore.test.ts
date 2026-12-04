import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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

  it('safely migrates legacy Phase 6-8 SQLite DBs missing language and bookmarks_json without data loss', async () => {
    const dbPath = await makeDbPath();

    // Create a legacy DB lacking `language` and `bookmarks_json`
    const legacyDb = new DatabaseSync(dbPath);
    legacyDb.exec(`
      CREATE TABLE meetings (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        source TEXT NOT NULL,
        status TEXT NOT NULL,
        processing_stage TEXT,
        processing_error TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        audio_path TEXT,
        audio_mime_type TEXT,
        audio_deleted_at INTEGER,
        share_token TEXT UNIQUE,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO meetings (
        id, title, source, status, started_at, duration_ms, share_token, created_at, updated_at
      ) VALUES (
        'legacy-mtg-1', 'Pre-Upgrade Sync', 'microphone', 'completed', 1700000000000, 42000, 'legacy_tok_1234567890', 1700000000000, 1700000000000
      );
    `);
    legacyDb.close();

    // Open with SqliteMeetingStore -> PRAGMA table_info migration runs automatically
    const migratedStore = new SqliteMeetingStore(dbPath);
    const legacyRow = await migratedStore.getMeeting('legacy-mtg-1');
    expect(legacyRow).not.toBeNull();
    expect(legacyRow!.title).toBe('Pre-Upgrade Sync');
    expect(legacyRow!.language).toBe('auto');
    expect(legacyRow!.bookmarks).toEqual([]);
    expect(legacyRow!.shareToken).toBe('legacy_tok_1234567890');

    // Adding a bookmark to the upgraded row and creating a new multi-language meeting both work
    const bm = await migratedStore.addBookmark('legacy-mtg-1', {
      timestampMs: 12_400,
      label: 'Legacy Follow-up',
    });
    expect(bm?.label).toBe('Legacy Follow-up');

    const newMeeting = await migratedStore.createMeeting({
      title: 'Hindi Sync',
      source: 'combined',
      language: 'hi-IN',
    });
    expect(newMeeting.language).toBe('hi-IN');
    expect(newMeeting.bookmarks).toEqual([]);

    migratedStore.close();
  });

  it('defaults legacy insights rows missing decision category and action item confirmedAt', async () => {
    const dbPath = await makeDbPath();
    const store = new SqliteMeetingStore(dbPath);
    const created = await store.createMeeting({
      title: 'Legacy Insights Meeting',
      source: 'microphone',
    });
    await store.applyBatchEnrichment(created.id, {
      speakers: [{ id: 'spk_1', label: 'Speaker 1', uncertain: false }],
      finalSegments: [
        {
          id: 'S1',
          seqIndex: 1,
          startMs: 0,
          endMs: 2500,
          text: 'Ship the landing page tomorrow.',
          speakerId: 'spk_1',
          speakerUncertain: false,
          stage: 'final',
          isFinal: true,
        },
      ],
      audioDeletedAt: Date.now(),
    });
    store.close();

    // Insert legacy insights JSON without `category` or `confirmedAt`
    const rawDb = new DatabaseSync(dbPath);
    rawDb
      .prepare(
        `INSERT INTO insights (
          meeting_id, summary, key_points_json, decisions_json, action_items_json,
          unresolved_issues_json, model_used, generated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        created.id,
        'Legacy summary',
        JSON.stringify(['Key point']),
        JSON.stringify([
          {
            id: 'dec-legacy',
            title: 'Legacy Decision',
            description: 'Stored before Phase 10.',
            evidenceSegmentIds: ['S1'],
            verified: true,
          },
        ]),
        JSON.stringify([
          {
            id: 'act-legacy',
            task: 'Follow up',
            assignee: null,
            deadline: null,
            evidenceSegmentIds: ['S1'],
            status: 'pending',
            verified: true,
          },
        ]),
        JSON.stringify([]),
        'gemini-3.5-flash',
        1700000001000
      );
    rawDb.close();

    const reopened = new SqliteMeetingStore(dbPath);
    const loaded = await reopened.getMeeting(created.id);
    expect(loaded?.notes?.decisions[0].category).toBe('agreement');
    expect(loaded?.notes?.actionItems[0].confirmedAt).toBeNull();
    reopened.close();
  });

  it('safely migrates legacy Phase 6-11 SQLite DBs missing speakers.display_name', async () => {
    const dbPath = await makeDbPath();

    const legacyDb = new DatabaseSync(dbPath);
    legacyDb.exec(`
      CREATE TABLE meetings (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        source TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'auto',
        bookmarks_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL,
        processing_stage TEXT,
        processing_error TEXT,
        retry_count INTEGER NOT NULL DEFAULT 0,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        audio_path TEXT,
        audio_mime_type TEXT,
        audio_deleted_at INTEGER,
        share_token TEXT UNIQUE,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE speakers (
        id TEXT PRIMARY KEY,
        meeting_id TEXT NOT NULL,
        label TEXT NOT NULL,
        uncertain INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE
      );
      CREATE TABLE transcript_segments (
        pk TEXT PRIMARY KEY,
        id TEXT NOT NULL,
        meeting_id TEXT NOT NULL,
        stage TEXT NOT NULL,
        seq_index INTEGER NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL,
        text TEXT NOT NULL,
        speaker_id TEXT,
        speaker_label TEXT,
        speaker_uncertain INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY (meeting_id) REFERENCES meetings(id) ON DELETE CASCADE,
        FOREIGN KEY (speaker_id) REFERENCES speakers(id) ON DELETE SET NULL
      );
      INSERT INTO meetings (
        id, title, source, status, started_at, duration_ms, created_at, updated_at
      ) VALUES (
        'legacy-spk-mtg', 'Pre-Phase-12 Call', 'microphone', 'completed', 1700000000000, 10000, 1700000000000, 1700000000000
      );
      INSERT INTO speakers (id, meeting_id, label, uncertain)
      VALUES ('legacy-spk-1', 'legacy-spk-mtg', 'Speaker 1', 0);
      INSERT INTO transcript_segments (
        pk, id, meeting_id, stage, seq_index, start_ms, end_ms, text, speaker_id, speaker_label, speaker_uncertain
      ) VALUES (
        'legacy-spk-mtg:final:S1', 'S1', 'legacy-spk-mtg', 'final', 1, 0, 3000, 'Migrated segment.', 'legacy-spk-1', 'Speaker 1', 0
      );
    `);
    legacyDb.close();

    const upgraded = new SqliteMeetingStore(dbPath);
    const beforeRename = await upgraded.getMeeting('legacy-spk-mtg');
    expect(beforeRename?.speakers[0]).toMatchObject({
      id: 'legacy-spk-1',
      label: 'Speaker 1',
      displayName: null,
    });

    const renamed = await upgraded.updateSpeakerName('legacy-spk-mtg', 'legacy-spk-1', 'Anvesh');
    expect(renamed.ok).toBe(true);
    if (renamed.ok) {
      expect(renamed.meeting.speakers[0].displayName).toBe('Anvesh');
      expect(renamed.meeting.finalSegments[0].speakerLabel).toBe('Anvesh');
    }
    upgraded.close();
  });
});
