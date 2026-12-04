import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  getSpeakerDisplayName,
  type AudioSourceMode,
  type LiveTranscriptSegment,
  type MeetingActionItem,
  type MeetingBookmark,
  type MeetingDecision,
  type MeetingLanguage,
  type MeetingNotes,
  type MeetingStatus,
  type ProcessingStage,
  type Speaker,
  type TranscriptSegment,
  type UnresolvedIssue,
} from '../../shared/protocol.js';
import { openDatabase } from '../db/sqlite.js';
import {
  applyActionItemPatchToItem,
  buildMergedNotes,
  generateCryptographicShareToken,
  type ActionItemPatch,
  type MeetingRecordInternal,
  type MeetingStore,
  type MergeTaskPackResult,
  type UpdateActionItemResult,
  type UpdateSpeakerNameResult,
} from './MeetingStore.js';

interface MeetingRow {
  id: string;
  title: string;
  source: AudioSourceMode;
  language?: MeetingLanguage;
  bookmarks_json?: string;
  status: MeetingStatus;
  processing_stage: ProcessingStage;
  processing_error: string | null;
  retry_count: number;
  started_at: number;
  ended_at: number | null;
  duration_ms: number;
  audio_path: string | null;
  audio_mime_type: string | null;
  audio_deleted_at: number | null;
  share_token: string | null;
  created_at: number;
  updated_at: number;
}

interface SpeakerRow {
  id: string;
  label: string;
  display_name?: string | null;
  uncertain: number;
}

interface SegmentRow {
  id: string;
  stage: 'live' | 'final';
  seq_index: number;
  start_ms: number;
  end_ms: number;
  text: string;
  speaker_id: string | null;
  speaker_label: string | null;
  speaker_uncertain: number;
}

interface InsightsRow {
  summary: string;
  key_points_json: string;
  decisions_json: string;
  action_items_json: string;
  unresolved_issues_json: string;
  model_used: string;
  generated_at: number;
}

export class SqliteMeetingStore implements MeetingStore {
  private readonly db: DatabaseSync;

  constructor(databasePath: string) {
    this.db = openDatabase(databasePath);
  }

  close(): void {
    this.db.close();
  }

  private runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  private hydrateRecord(row: MeetingRow): MeetingRecordInternal {
    const speakerRows = this.db
      .prepare(
        'SELECT id, label, display_name, uncertain FROM speakers WHERE meeting_id = ? ORDER BY rowid ASC'
      )
      .all(row.id) as unknown as SpeakerRow[];

    const segmentRows = this.db
      .prepare(
        `SELECT id, stage, seq_index, start_ms, end_ms, text, speaker_id, speaker_label, speaker_uncertain
         FROM transcript_segments
         WHERE meeting_id = ?
         ORDER BY seq_index ASC`
      )
      .all(row.id) as unknown as SegmentRow[];

    const insightRow = this.db
      .prepare(
        `SELECT summary, key_points_json, decisions_json, action_items_json, unresolved_issues_json, model_used, generated_at
         FROM insights
         WHERE meeting_id = ?`
      )
      .get(row.id) as unknown as InsightsRow | undefined;

    const speakers: Speaker[] = speakerRows.map((s) => ({
      id: s.id,
      label: s.label,
      displayName: s.display_name ?? null,
      uncertain: Boolean(s.uncertain),
    }));
    const speakerDisplayById = new Map(
      speakers.map((s) => [s.id, getSpeakerDisplayName(s)])
    );

    const liveSegments: TranscriptSegment[] = [];
    const finalSegments: TranscriptSegment[] = [];
    for (const seg of segmentRows) {
      const resolvedLabel =
        seg.speaker_id && speakerDisplayById.has(seg.speaker_id)
          ? speakerDisplayById.get(seg.speaker_id)!
          : (seg.speaker_label ?? undefined);
      const mapped: TranscriptSegment = {
        id: seg.id,
        seqIndex: seg.seq_index,
        startMs: seg.start_ms,
        endMs: seg.end_ms,
        text: seg.text,
        speakerId: seg.speaker_id ?? null,
        speakerLabel: resolvedLabel,
        speakerUncertain: Boolean(seg.speaker_uncertain),
        stage: seg.stage,
        isFinal: true,
      };
      if (seg.stage === 'final') {
        finalSegments.push(mapped);
      } else {
        liveSegments.push(mapped);
      }
    }

    const notes: MeetingNotes | null = insightRow
      ? {
          summary: insightRow.summary,
          keyPoints: JSON.parse(insightRow.key_points_json) as string[],
          decisions: (JSON.parse(insightRow.decisions_json) as MeetingDecision[]).map((d) => ({
            ...d,
            category: d.category ?? 'agreement',
          })),
          actionItems: (JSON.parse(insightRow.action_items_json) as MeetingActionItem[]).map(
            (a) => ({
              ...a,
              confirmedAt: a.confirmedAt ?? null,
            })
          ),
          unresolvedIssues: JSON.parse(insightRow.unresolved_issues_json) as UnresolvedIssue[],
          modelUsed: insightRow.model_used,
          generatedAt: insightRow.generated_at,
        }
      : null;

    let bookmarks: MeetingBookmark[] = [];
    if (row.bookmarks_json) {
      try {
        const parsed = JSON.parse(row.bookmarks_json);
        if (Array.isArray(parsed)) bookmarks = parsed as MeetingBookmark[];
      } catch {
        bookmarks = [];
      }
    }

    return {
      id: row.id,
      title: row.title,
      source: row.source,
      language: row.language ?? 'auto',
      bookmarks,
      status: row.status,
      processingStage: row.processing_stage ?? null,
      processingError: row.processing_error ?? null,
      retryCount: row.retry_count,
      startedAt: row.started_at,
      endedAt: row.ended_at ?? null,
      durationMs: row.duration_ms,
      audioPath: row.audio_path ?? null,
      audioMimeType: row.audio_mime_type ?? null,
      audioDeletedAt: row.audio_deleted_at ?? null,
      shareToken: row.share_token ?? null,
      speakers,
      liveSegments,
      finalSegments,
      notes,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async createMeeting(input: {
    id?: string;
    title: string;
    source: AudioSourceMode;
    language?: MeetingLanguage;
    startedAt?: number;
  }): Promise<MeetingRecordInternal> {
    const now = Date.now();
    const id = input.id?.trim() || randomUUID();
    const title = input.title.trim() || 'Untitled Meeting';
    const language: MeetingLanguage = input.language ?? 'auto';
    const startedAt = input.startedAt ?? now;

    this.db
      .prepare(
        `INSERT INTO meetings (
          id, title, source, language, bookmarks_json, status, processing_stage, processing_error, retry_count,
          started_at, ended_at, duration_ms, audio_path, audio_mime_type, audio_deleted_at,
          share_token, created_at, updated_at
        ) VALUES (?, ?, ?, ?, '[]', 'recording', NULL, NULL, 0, ?, NULL, 0, NULL, NULL, NULL, NULL, ?, ?)`
      )
      .run(id, title, input.source, language, startedAt, now, now);

    return (await this.getMeeting(id))!;
  }

  async getMeeting(id: string): Promise<MeetingRecordInternal | null> {
    const row = this.db
      .prepare('SELECT * FROM meetings WHERE id = ?')
      .get(id) as unknown as MeetingRow | undefined;
    return row ? this.hydrateRecord(row) : null;
  }

  async getByShareToken(token: string): Promise<MeetingRecordInternal | null> {
    const row = this.db
      .prepare('SELECT * FROM meetings WHERE share_token = ?')
      .get(token) as unknown as MeetingRow | undefined;
    return row ? this.hydrateRecord(row) : null;
  }

  async generateShareToken(meetingId: string): Promise<string | null> {
    const existing = this.db
      .prepare('SELECT share_token FROM meetings WHERE id = ?')
      .get(meetingId) as unknown as { share_token: string | null } | undefined;

    if (!existing) return null;
    if (existing.share_token) return existing.share_token;

    const token = generateCryptographicShareToken();
    const now = Date.now();
    this.db
      .prepare('UPDATE meetings SET share_token = ?, updated_at = ? WHERE id = ?')
      .run(token, now, meetingId);
    return token;
  }

  async updateTitle(id: string, title: string): Promise<MeetingRecordInternal | null> {
    const current = await this.getMeeting(id);
    if (!current) return null;

    const nextTitle = title.trim() || current.title;
    this.db
      .prepare('UPDATE meetings SET title = ?, updated_at = ? WHERE id = ?')
      .run(nextTitle, Date.now(), id);
    return this.getMeeting(id);
  }

  async addBookmark(
    meetingId: string,
    input: { timestampMs: number; label: string }
  ): Promise<MeetingBookmark | null> {
    const current = await this.getMeeting(meetingId);
    if (!current) return null;

    const bookmark: MeetingBookmark = {
      id: `bm-${current.bookmarks.length + 1}`,
      timestampMs: Math.max(0, Math.floor(input.timestampMs)),
      label: input.label.trim() || `Bookmark ${current.bookmarks.length + 1}`,
      createdAt: Date.now(),
    };
    const nextBookmarks = [...current.bookmarks, bookmark];
    this.db
      .prepare('UPDATE meetings SET bookmarks_json = ?, updated_at = ? WHERE id = ?')
      .run(JSON.stringify(nextBookmarks), Date.now(), meetingId);

    return bookmark;
  }

  async updateActionItem(
    meetingId: string,
    itemId: string,
    patch: ActionItemPatch
  ): Promise<UpdateActionItemResult> {
    const current = await this.getMeeting(meetingId);
    if (!current) return { ok: false, reason: 'MEETING_NOT_FOUND' };
    if (!current.notes) return { ok: false, reason: 'ITEM_NOT_FOUND' };

    const idx = current.notes.actionItems.findIndex((a) => a.id === itemId);
    if (idx === -1) return { ok: false, reason: 'ITEM_NOT_FOUND' };

    const now = Date.now();
    const updatedActionItems = current.notes.actionItems.map((a, i) =>
      i === idx ? applyActionItemPatchToItem(a, patch, now) : a
    );
    this.runInTransaction(() => {
      this.db
        .prepare('UPDATE insights SET action_items_json = ? WHERE meeting_id = ?')
        .run(JSON.stringify(updatedActionItems), meetingId);
      this.db
        .prepare('UPDATE meetings SET updated_at = ? WHERE id = ?')
        .run(now, meetingId);
    });

    const refreshed = await this.getMeeting(meetingId);
    return { ok: true, meeting: refreshed! };
  }

  async mergeTaskPack(
    meetingId: string,
    incomingItems: readonly MeetingActionItem[]
  ): Promise<MergeTaskPackResult> {
    const current = await this.getMeeting(meetingId);
    if (!current) return { ok: false, reason: 'MEETING_NOT_FOUND' };

    const now = Date.now();
    const { notes, mergedCount, skippedCount } = buildMergedNotes(current, incomingItems, now);

    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO insights (
            meeting_id, summary, key_points_json, decisions_json,
            action_items_json, unresolved_issues_json, model_used, generated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(meeting_id) DO UPDATE SET
            action_items_json = excluded.action_items_json`
        )
        .run(
          meetingId,
          notes.summary,
          JSON.stringify(notes.keyPoints),
          JSON.stringify(notes.decisions),
          JSON.stringify(notes.actionItems),
          JSON.stringify(notes.unresolvedIssues),
          notes.modelUsed,
          notes.generatedAt
        );
      this.db
        .prepare('UPDATE meetings SET updated_at = ? WHERE id = ?')
        .run(now, meetingId);
    });

    const refreshed = await this.getMeeting(meetingId);
    return { ok: true, mergedCount, skippedCount, meeting: refreshed! };
  }

  async updateSpeakerName(
    meetingId: string,
    speakerId: string,
    displayName: string
  ): Promise<UpdateSpeakerNameResult> {
    const now = Date.now();
    const cleaned = displayName.trim();
    const nextDisplayName = cleaned.length > 0 ? cleaned : null;

    const status = this.runInTransaction<'OK' | 'MEETING_NOT_FOUND' | 'SPEAKER_NOT_FOUND'>(() => {
      const meetingRow = this.db
        .prepare('SELECT id FROM meetings WHERE id = ?')
        .get(meetingId) as { id: string } | undefined;
      if (!meetingRow) return 'MEETING_NOT_FOUND';

      const speakerRow = this.db
        .prepare('SELECT id, label FROM speakers WHERE id = ? AND meeting_id = ?')
        .get(speakerId, meetingId) as { id: string; label: string } | undefined;
      if (!speakerRow) return 'SPEAKER_NOT_FOUND';

      const effectiveLabel = nextDisplayName ?? speakerRow.label;

      this.db
        .prepare('UPDATE speakers SET display_name = ? WHERE id = ? AND meeting_id = ?')
        .run(nextDisplayName, speakerId, meetingId);

      this.db
        .prepare(
          'UPDATE transcript_segments SET speaker_label = ? WHERE meeting_id = ? AND speaker_id = ?'
        )
        .run(effectiveLabel, meetingId, speakerId);

      this.db
        .prepare('UPDATE meetings SET updated_at = ? WHERE id = ?')
        .run(now, meetingId);

      return 'OK';
    });

    if (status === 'MEETING_NOT_FOUND') return { ok: false, reason: 'MEETING_NOT_FOUND' };
    if (status === 'SPEAKER_NOT_FOUND') return { ok: false, reason: 'SPEAKER_NOT_FOUND' };

    const refreshed = await this.getMeeting(meetingId);
    return { ok: true, meeting: refreshed! };
  }

  async upsertLiveSegment(meetingId: string, segment: LiveTranscriptSegment): Promise<void> {
    const exists = this.db
      .prepare('SELECT 1 FROM meetings WHERE id = ?')
      .get(meetingId);
    if (!exists) return;

    const pk = `${meetingId}:live:${segment.id}`;
    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO transcript_segments (
            pk, id, meeting_id, stage, seq_index, start_ms, end_ms, text,
            speaker_id, speaker_label, speaker_uncertain
          ) VALUES (?, ?, ?, 'live', ?, ?, ?, ?, NULL, NULL, 1)
          ON CONFLICT(pk) DO UPDATE SET
            seq_index = excluded.seq_index,
            start_ms = excluded.start_ms,
            end_ms = excluded.end_ms,
            text = excluded.text`
        )
        .run(
          pk,
          segment.id,
          meetingId,
          segment.seqIndex,
          segment.startMs,
          segment.endMs,
          segment.text
        );
      this.db
        .prepare('UPDATE meetings SET updated_at = ? WHERE id = ?')
        .run(Date.now(), meetingId);
    });
  }

  async markProcessingStarted(
    meetingId: string,
    params: {
      stage: ProcessingStage;
      audioPath?: string;
      audioMimeType?: string;
      durationMs?: number;
      endedAt?: number;
    }
  ): Promise<MeetingRecordInternal | null> {
    const current = await this.getMeeting(meetingId);
    if (!current) return null;

    const audioPath = params.audioPath !== undefined ? params.audioPath : current.audioPath;
    const audioMimeType =
      params.audioMimeType !== undefined ? params.audioMimeType : current.audioMimeType;
    const durationMs =
      params.durationMs !== undefined && Number.isFinite(params.durationMs)
        ? Math.max(0, Math.floor(params.durationMs))
        : current.durationMs;
    const endedAt =
      params.endedAt !== undefined && Number.isFinite(params.endedAt)
        ? params.endedAt
        : current.endedAt ?? Date.now();

    this.db
      .prepare(
        `UPDATE meetings SET
          status = 'processing',
          processing_stage = ?,
          processing_error = NULL,
          audio_path = ?,
          audio_mime_type = ?,
          duration_ms = ?,
          ended_at = ?,
          updated_at = ?
        WHERE id = ?`
      )
      .run(
        params.stage,
        audioPath,
        audioMimeType,
        durationMs,
        endedAt,
        Date.now(),
        meetingId
      );

    return this.getMeeting(meetingId);
  }

  async applyBatchEnrichment(
    meetingId: string,
    params: {
      speakers: Speaker[];
      finalSegments: TranscriptSegment[];
      audioDeletedAt: number | null;
    }
  ): Promise<MeetingRecordInternal | null> {
    const current = await this.getMeeting(meetingId);
    if (!current) return null;

    this.runInTransaction(() => {
      // Clear final segments before replacing speakers so FK ON DELETE SET NULL doesn't interfere
      this.db
        .prepare("DELETE FROM transcript_segments WHERE meeting_id = ? AND stage = 'final'")
        .run(meetingId);
      this.db.prepare('DELETE FROM speakers WHERE meeting_id = ?').run(meetingId);

      const insertSpeaker = this.db.prepare(
        'INSERT INTO speakers (id, meeting_id, label, display_name, uncertain) VALUES (?, ?, ?, ?, ?)'
      );
      for (const spk of params.speakers) {
        const cleanedDisplay = spk.displayName?.trim() || null;
        insertSpeaker.run(spk.id, meetingId, spk.label, cleanedDisplay, spk.uncertain ? 1 : 0);
      }

      const insertSeg = this.db.prepare(
        `INSERT INTO transcript_segments (
          pk, id, meeting_id, stage, seq_index, start_ms, end_ms, text,
          speaker_id, speaker_label, speaker_uncertain
        ) VALUES (?, ?, ?, 'final', ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const seg of params.finalSegments) {
        insertSeg.run(
          `${meetingId}:final:${seg.id}`,
          seg.id,
          meetingId,
          seg.seqIndex,
          seg.startMs,
          seg.endMs,
          seg.text,
          seg.speakerId,
          seg.speakerLabel ?? null,
          seg.speakerUncertain ? 1 : 0
        );
      }

      const nextAudioPath = params.audioDeletedAt !== null ? null : current.audioPath;
      const nextAudioDeletedAt =
        params.audioDeletedAt !== null ? params.audioDeletedAt : current.audioDeletedAt;

      this.db
        .prepare(
          `UPDATE meetings SET
            status = 'completed',
            processing_stage = 'done',
            processing_error = NULL,
            audio_path = ?,
            audio_deleted_at = ?,
            updated_at = ?
          WHERE id = ?`
        )
        .run(nextAudioPath, nextAudioDeletedAt, Date.now(), meetingId);
    });

    return this.getMeeting(meetingId);
  }

  async markEnrichmentFailed(
    meetingId: string,
    params: {
      errorMessage: string;
      retainAudioPath: string | null;
    }
  ): Promise<MeetingRecordInternal | null> {
    const current = await this.getMeeting(meetingId);
    if (!current) return null;

    const status: MeetingStatus = current.liveSegments.length > 0 ? 'partial' : 'failed';
    this.db
      .prepare(
        `UPDATE meetings SET
          status = ?,
          processing_error = ?,
          audio_path = ?,
          updated_at = ?
        WHERE id = ?`
      )
      .run(status, params.errorMessage, params.retainAudioPath, Date.now(), meetingId);

    return this.getMeeting(meetingId);
  }

  async saveInsights(meetingId: string, notes: MeetingNotes): Promise<MeetingRecordInternal | null> {
    const current = await this.getMeeting(meetingId);
    if (!current) return null;

    const status: MeetingStatus = current.finalSegments.length > 0 ? 'completed' : 'partial';

    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO insights (
            meeting_id, summary, key_points_json, decisions_json,
            action_items_json, unresolved_issues_json, model_used, generated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(meeting_id) DO UPDATE SET
            summary = excluded.summary,
            key_points_json = excluded.key_points_json,
            decisions_json = excluded.decisions_json,
            action_items_json = excluded.action_items_json,
            unresolved_issues_json = excluded.unresolved_issues_json,
            model_used = excluded.model_used,
            generated_at = excluded.generated_at`
        )
        .run(
          meetingId,
          notes.summary,
          JSON.stringify(notes.keyPoints),
          JSON.stringify(notes.decisions),
          JSON.stringify(notes.actionItems),
          JSON.stringify(notes.unresolvedIssues),
          notes.modelUsed,
          notes.generatedAt
        );

      this.db
        .prepare(
          `UPDATE meetings SET
            status = ?,
            processing_stage = 'done',
            processing_error = NULL,
            updated_at = ?
          WHERE id = ?`
        )
        .run(status, Date.now(), meetingId);
    });

    return this.getMeeting(meetingId);
  }

  async markIntelligenceFailed(
    meetingId: string,
    errorMessage: string
  ): Promise<MeetingRecordInternal | null> {
    const current = await this.getMeeting(meetingId);
    if (!current) return null;

    const status: MeetingStatus =
      current.finalSegments.length > 0 || current.liveSegments.length > 0 ? 'partial' : 'failed';

    this.db
      .prepare(
        `UPDATE meetings SET
          status = ?,
          processing_stage = 'generating_insights',
          processing_error = ?,
          updated_at = ?
        WHERE id = ?`
      )
      .run(status, errorMessage, Date.now(), meetingId);

    return this.getMeeting(meetingId);
  }

  async incrementRetry(meetingId: string): Promise<MeetingRecordInternal | null> {
    const current = await this.getMeeting(meetingId);
    if (!current) return null;

    this.db
      .prepare('UPDATE meetings SET retry_count = retry_count + 1, updated_at = ? WHERE id = ?')
      .run(Date.now(), meetingId);
    return this.getMeeting(meetingId);
  }
}
