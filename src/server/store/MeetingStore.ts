import { randomBytes, randomUUID } from 'node:crypto';
import {
  getSpeakerDisplayName,
  type AudioSourceMode,
  type LiveTranscriptSegment,
  MeetingActionItem,
  MeetingBookmark,
  MeetingDto,
  MeetingLanguage,
  MeetingNotes,
  MeetingStatus,
  ProcessingStage,
  SharedMeetingDto,
  Speaker,
  TranscriptSegment,
} from '../../shared/protocol.js';

export interface MeetingRecordInternal {
  id: string;
  title: string;
  source: AudioSourceMode;
  language: MeetingLanguage;
  bookmarks: MeetingBookmark[];
  status: MeetingStatus;
  processingStage: ProcessingStage;
  processingError: string | null;
  retryCount: number;
  startedAt: number;
  endedAt: number | null;
  durationMs: number;
  audioPath: string | null;
  audioMimeType: string | null;
  audioDeletedAt: number | null;
  shareToken: string | null;
  speakers: Speaker[];
  liveSegments: TranscriptSegment[];
  finalSegments: TranscriptSegment[];
  notes: MeetingNotes | null;
  createdAt: number;
  updatedAt: number;
}

export function generateCryptographicShareToken(): string {
  return randomBytes(32).toString('base64url');
}

export function toMeetingDto(record: MeetingRecordInternal): MeetingDto {
  const activeTranscript =
    record.finalSegments.length > 0 ? record.finalSegments : record.liveSegments;

  return {
    id: record.id,
    title: record.title,
    source: record.source,
    language: record.language,
    bookmarks: record.bookmarks,
    status: record.status,
    processingStage: record.processingStage,
    processingError: record.processingError,
    retryCount: record.retryCount,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
    durationMs: record.durationMs,
    audioDeletedAt: record.audioDeletedAt,
    shareToken: record.shareToken,
    canRetry: Boolean(record.audioPath && (record.status === 'partial' || record.status === 'failed')),
    canAnalyze: Boolean(
      activeTranscript.length > 0 &&
        record.status !== 'recording' &&
        record.status !== 'processing'
    ),
    speakers: record.speakers,
    transcript: activeTranscript,
    liveFallbackSegments: record.liveSegments,
    notes: record.notes,
  };
}

/**
 * Strictly sanitized read-only public projection.
 * Intentionally omits owner meeting UUID (`id`), internal audio paths, retry state, and processing errors.
 */
export function toSharedMeetingDto(record: MeetingRecordInternal): SharedMeetingDto {
  const activeTranscript =
    record.finalSegments.length > 0 ? record.finalSegments : record.liveSegments;

  return {
    title: record.title,
    source: record.source,
    language: record.language,
    bookmarks: record.bookmarks,
    status: record.status,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
    durationMs: record.durationMs,
    speakers: record.speakers,
    transcript: activeTranscript,
    notes: record.notes,
    shared: true,
  };
}

export interface ActionItemPatch {
  status?: 'pending' | 'completed';
  assignee?: string | null;
  confirmDone?: boolean;
}

export type UpdateActionItemResult =
  | { ok: true; meeting: MeetingRecordInternal }
  | { ok: false; reason: 'MEETING_NOT_FOUND' | 'ITEM_NOT_FOUND' };

export type MergeTaskPackResult =
  | { ok: true; mergedCount: number; skippedCount: number; meeting: MeetingRecordInternal }
  | { ok: false; reason: 'MEETING_NOT_FOUND' };

export type UpdateSpeakerNameResult =
  | { ok: true; meeting: MeetingRecordInternal }
  | { ok: false; reason: 'MEETING_NOT_FOUND' | 'SPEAKER_NOT_FOUND' };

export function applyActionItemPatchToItem(
  item: MeetingActionItem,
  patch: ActionItemPatch,
  now: number = Date.now()
): MeetingActionItem {
  const next: MeetingActionItem = { ...item };

  if (patch.assignee !== undefined) {
    const cleaned = patch.assignee === null ? null : patch.assignee.trim();
    next.assignee = cleaned && cleaned.length > 0 ? cleaned : null;
  }

  if (patch.confirmDone === true) {
    next.status = 'completed';
    next.confirmedAt = now;
  } else if (patch.confirmDone === false) {
    next.status = 'pending';
    next.confirmedAt = null;
  } else if (patch.status !== undefined) {
    next.status = patch.status;
    if (patch.status === 'pending') {
      next.confirmedAt = null;
    }
  }

  return next;
}

export function buildMergedNotes(
  record: MeetingRecordInternal,
  incomingItems: readonly MeetingActionItem[],
  now: number = Date.now()
): { notes: MeetingNotes; mergedCount: number; skippedCount: number } {
  const activeSegments =
    record.finalSegments.length > 0 ? record.finalSegments : record.liveSegments;
  const validSegmentIds = new Set(activeSegments.map((s) => s.id));

  const baseNotes: MeetingNotes = record.notes ?? {
    summary: 'Imported external task pack.',
    keyPoints: [],
    decisions: [],
    actionItems: [],
    unresolvedIssues: [],
    modelUsed: 'task-pack-import',
    generatedAt: now,
  };

  const existingIds = new Set(baseNotes.actionItems.map((a) => a.id));
  const mergedItems: MeetingActionItem[] = [...baseNotes.actionItems];
  let mergedCount = 0;
  let skippedCount = 0;

  for (const incoming of incomingItems) {
    const id = incoming.id.trim();
    if (!id || existingIds.has(id)) {
      skippedCount++;
      continue;
    }
    existingIds.add(id);

    const validEvidence = (incoming.evidenceSegmentIds ?? []).filter((segId) =>
      validSegmentIds.has(segId)
    );

    mergedItems.push({
      id,
      task: incoming.task.trim(),
      assignee: incoming.assignee?.trim() || null,
      deadline: incoming.deadline?.trim() || null,
      evidenceSegmentIds: validEvidence,
      status: incoming.status === 'completed' ? 'completed' : 'pending',
      confirmedAt: incoming.status === 'completed' ? (incoming.confirmedAt ?? null) : null,
      verified: validEvidence.length > 0,
    });
    mergedCount++;
  }

  return {
    notes: {
      ...baseNotes,
      actionItems: mergedItems,
    },
    mergedCount,
    skippedCount,
  };
}

export interface MeetingStore {
  createMeeting(input: {
    id?: string;
    title: string;
    source: AudioSourceMode;
    language?: MeetingLanguage;
    startedAt?: number;
  }): Promise<MeetingRecordInternal>;
  getMeeting(id: string): Promise<MeetingRecordInternal | null>;
  getByShareToken(token: string): Promise<MeetingRecordInternal | null>;
  generateShareToken(meetingId: string): Promise<string | null>;
  updateTitle(id: string, title: string): Promise<MeetingRecordInternal | null>;
  addBookmark(
    meetingId: string,
    input: { timestampMs: number; label: string }
  ): Promise<MeetingBookmark | null>;
  updateActionItem(
    meetingId: string,
    itemId: string,
    patch: ActionItemPatch
  ): Promise<UpdateActionItemResult>;
  mergeTaskPack(
    meetingId: string,
    incomingItems: readonly MeetingActionItem[]
  ): Promise<MergeTaskPackResult>;
  updateSpeakerName(
    meetingId: string,
    speakerId: string,
    displayName: string
  ): Promise<UpdateSpeakerNameResult>;
  upsertLiveSegment(meetingId: string, segment: LiveTranscriptSegment): Promise<void>;
  markProcessingStarted(
    meetingId: string,
    params: {
      stage: ProcessingStage;
      audioPath?: string;
      audioMimeType?: string;
      durationMs?: number;
      endedAt?: number;
    }
  ): Promise<MeetingRecordInternal | null>;
  applyBatchEnrichment(
    meetingId: string,
    params: {
      speakers: Speaker[];
      finalSegments: TranscriptSegment[];
      audioDeletedAt: number | null;
    }
  ): Promise<MeetingRecordInternal | null>;
  markEnrichmentFailed(
    meetingId: string,
    params: {
      errorMessage: string;
      retainAudioPath: string | null;
    }
  ): Promise<MeetingRecordInternal | null>;
  saveInsights(meetingId: string, notes: MeetingNotes): Promise<MeetingRecordInternal | null>;
  markIntelligenceFailed(
    meetingId: string,
    errorMessage: string
  ): Promise<MeetingRecordInternal | null>;
  incrementRetry(meetingId: string): Promise<MeetingRecordInternal | null>;
  close?(): void;
}

export class InMemoryMeetingStore implements MeetingStore {
  private readonly records = new Map<string, MeetingRecordInternal>();

  async createMeeting(input: {
    id?: string;
    title: string;
    source: AudioSourceMode;
    language?: MeetingLanguage;
    startedAt?: number;
  }): Promise<MeetingRecordInternal> {
    const now = Date.now();
    const id = input.id?.trim() || randomUUID();
    const record: MeetingRecordInternal = {
      id,
      title: input.title.trim() || 'Untitled Meeting',
      source: input.source,
      language: input.language ?? 'auto',
      bookmarks: [],
      status: 'recording',
      processingStage: null,
      processingError: null,
      retryCount: 0,
      startedAt: input.startedAt ?? now,
      endedAt: null,
      durationMs: 0,
      audioPath: null,
      audioMimeType: null,
      audioDeletedAt: null,
      shareToken: null,
      speakers: [],
      liveSegments: [],
      finalSegments: [],
      notes: null,
      createdAt: now,
      updatedAt: now,
    };
    this.records.set(id, record);
    return structuredClone(record);
  }

  async getMeeting(id: string): Promise<MeetingRecordInternal | null> {
    const rec = this.records.get(id);
    return rec ? structuredClone(rec) : null;
  }

  async getByShareToken(token: string): Promise<MeetingRecordInternal | null> {
    for (const rec of this.records.values()) {
      if (rec.shareToken === token) {
        return structuredClone(rec);
      }
    }
    return null;
  }

  async generateShareToken(meetingId: string): Promise<string | null> {
    const rec = this.records.get(meetingId);
    if (!rec) return null;
    if (!rec.shareToken) {
      rec.shareToken = generateCryptographicShareToken();
      rec.updatedAt = Date.now();
    }
    return rec.shareToken;
  }

  async updateTitle(id: string, title: string): Promise<MeetingRecordInternal | null> {
    const rec = this.records.get(id);
    if (!rec) return null;
    rec.title = title.trim() || rec.title;
    rec.updatedAt = Date.now();
    return structuredClone(rec);
  }

  async addBookmark(
    meetingId: string,
    input: { timestampMs: number; label: string }
  ): Promise<MeetingBookmark | null> {
    const rec = this.records.get(meetingId);
    if (!rec) return null;

    const bookmark: MeetingBookmark = {
      id: `bm-${rec.bookmarks.length + 1}`,
      timestampMs: Math.max(0, Math.floor(input.timestampMs)),
      label: input.label.trim() || `Bookmark ${rec.bookmarks.length + 1}`,
      createdAt: Date.now(),
    };
    rec.bookmarks.push(bookmark);
    rec.updatedAt = Date.now();
    return structuredClone(bookmark);
  }

  async updateActionItem(
    meetingId: string,
    itemId: string,
    patch: ActionItemPatch
  ): Promise<UpdateActionItemResult> {
    const rec = this.records.get(meetingId);
    if (!rec) return { ok: false, reason: 'MEETING_NOT_FOUND' };
    if (!rec.notes) return { ok: false, reason: 'ITEM_NOT_FOUND' };

    const idx = rec.notes.actionItems.findIndex((a) => a.id === itemId);
    if (idx === -1) return { ok: false, reason: 'ITEM_NOT_FOUND' };

    const now = Date.now();
    rec.notes.actionItems[idx] = applyActionItemPatchToItem(rec.notes.actionItems[idx], patch, now);
    rec.updatedAt = now;
    return { ok: true, meeting: structuredClone(rec) };
  }

  async mergeTaskPack(
    meetingId: string,
    incomingItems: readonly MeetingActionItem[]
  ): Promise<MergeTaskPackResult> {
    const rec = this.records.get(meetingId);
    if (!rec) return { ok: false, reason: 'MEETING_NOT_FOUND' };

    const now = Date.now();
    const { notes, mergedCount, skippedCount } = buildMergedNotes(rec, incomingItems, now);
    rec.notes = notes;
    rec.updatedAt = now;
    return { ok: true, mergedCount, skippedCount, meeting: structuredClone(rec) };
  }

  async updateSpeakerName(
    meetingId: string,
    speakerId: string,
    displayName: string
  ): Promise<UpdateSpeakerNameResult> {
    const rec = this.records.get(meetingId);
    if (!rec) return { ok: false, reason: 'MEETING_NOT_FOUND' };

    const spk = rec.speakers.find((s) => s.id === speakerId);
    if (!spk) return { ok: false, reason: 'SPEAKER_NOT_FOUND' };

    const cleaned = displayName.trim();
    spk.displayName = cleaned.length > 0 ? cleaned : null;
    const effectiveLabel = getSpeakerDisplayName(spk);

    for (const seg of rec.finalSegments) {
      if (seg.speakerId === speakerId) {
        seg.speakerLabel = effectiveLabel;
      }
    }
    for (const seg of rec.liveSegments) {
      if (seg.speakerId === speakerId) {
        seg.speakerLabel = effectiveLabel;
      }
    }
    rec.updatedAt = Date.now();
    return { ok: true, meeting: structuredClone(rec) };
  }

  async upsertLiveSegment(meetingId: string, segment: LiveTranscriptSegment): Promise<void> {
    const rec = this.records.get(meetingId);
    if (!rec) return;

    const mapped: TranscriptSegment = {
      id: segment.id,
      seqIndex: segment.seqIndex,
      startMs: segment.startMs,
      endMs: segment.endMs,
      text: segment.text,
      speakerId: null,
      speakerLabel: undefined,
      speakerUncertain: true,
      stage: 'live',
      isFinal: true,
    };

    const existingIdx = rec.liveSegments.findIndex((s) => s.id === segment.id);
    if (existingIdx !== -1) {
      rec.liveSegments[existingIdx] = mapped;
    } else {
      rec.liveSegments.push(mapped);
    }
    rec.updatedAt = Date.now();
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
    const rec = this.records.get(meetingId);
    if (!rec) return null;

    rec.status = 'processing';
    rec.processingStage = params.stage;
    rec.processingError = null;
    if (params.audioPath !== undefined) rec.audioPath = params.audioPath;
    if (params.audioMimeType !== undefined) rec.audioMimeType = params.audioMimeType;
    if (params.durationMs !== undefined && Number.isFinite(params.durationMs)) {
      rec.durationMs = Math.max(0, Math.floor(params.durationMs));
    }
    if (params.endedAt !== undefined && Number.isFinite(params.endedAt)) {
      rec.endedAt = params.endedAt;
    } else if (rec.endedAt === null) {
      rec.endedAt = Date.now();
    }
    rec.updatedAt = Date.now();
    return structuredClone(rec);
  }

  async applyBatchEnrichment(
    meetingId: string,
    params: {
      speakers: Speaker[];
      finalSegments: TranscriptSegment[];
      audioDeletedAt: number | null;
    }
  ): Promise<MeetingRecordInternal | null> {
    const rec = this.records.get(meetingId);
    if (!rec) return null;

    rec.speakers = params.speakers;
    rec.finalSegments = params.finalSegments;
    rec.status = 'completed';
    rec.processingStage = 'done';
    rec.processingError = null;
    if (params.audioDeletedAt !== null) {
      rec.audioPath = null;
      rec.audioDeletedAt = params.audioDeletedAt;
    }
    rec.updatedAt = Date.now();
    return structuredClone(rec);
  }

  async markEnrichmentFailed(
    meetingId: string,
    params: {
      errorMessage: string;
      retainAudioPath: string | null;
    }
  ): Promise<MeetingRecordInternal | null> {
    const rec = this.records.get(meetingId);
    if (!rec) return null;

    rec.status = rec.liveSegments.length > 0 ? 'partial' : 'failed';
    rec.processingError = params.errorMessage;
    rec.audioPath = params.retainAudioPath;
    rec.updatedAt = Date.now();
    return structuredClone(rec);
  }

  async saveInsights(meetingId: string, notes: MeetingNotes): Promise<MeetingRecordInternal | null> {
    const rec = this.records.get(meetingId);
    if (!rec) return null;

    rec.notes = notes;
    rec.status = rec.finalSegments.length > 0 ? 'completed' : 'partial';
    rec.processingStage = 'done';
    rec.processingError = null;
    rec.updatedAt = Date.now();
    return structuredClone(rec);
  }

  async markIntelligenceFailed(
    meetingId: string,
    errorMessage: string
  ): Promise<MeetingRecordInternal | null> {
    const rec = this.records.get(meetingId);
    if (!rec) return null;

    rec.status =
      rec.finalSegments.length > 0 || rec.liveSegments.length > 0 ? 'partial' : 'failed';
    rec.processingStage = 'generating_insights';
    rec.processingError = errorMessage;
    rec.updatedAt = Date.now();
    return structuredClone(rec);
  }

  async incrementRetry(meetingId: string): Promise<MeetingRecordInternal | null> {
    const rec = this.records.get(meetingId);
    if (!rec) return null;
    rec.retryCount += 1;
    rec.updatedAt = Date.now();
    return structuredClone(rec);
  }
}
