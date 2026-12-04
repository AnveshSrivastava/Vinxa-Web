import { randomUUID } from 'node:crypto';
import type {
  AudioSourceMode,
  LiveTranscriptSegment,
  MeetingDto,
  MeetingNotes,
  MeetingStatus,
  ProcessingStage,
  Speaker,
  TranscriptSegment,
} from '../../shared/protocol.js';

export interface MeetingRecordInternal {
  id: string;
  title: string;
  source: AudioSourceMode;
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
  speakers: Speaker[];
  liveSegments: TranscriptSegment[];
  finalSegments: TranscriptSegment[];
  notes: MeetingNotes | null;
  createdAt: number;
  updatedAt: number;
}

export function toMeetingDto(record: MeetingRecordInternal): MeetingDto {
  const activeTranscript =
    record.finalSegments.length > 0 ? record.finalSegments : record.liveSegments;

  return {
    id: record.id,
    title: record.title,
    source: record.source,
    status: record.status,
    processingStage: record.processingStage,
    processingError: record.processingError,
    retryCount: record.retryCount,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
    durationMs: record.durationMs,
    audioDeletedAt: record.audioDeletedAt,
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

export interface MeetingStore {
  createMeeting(input: {
    id?: string;
    title: string;
    source: AudioSourceMode;
    startedAt?: number;
  }): Promise<MeetingRecordInternal>;
  getMeeting(id: string): Promise<MeetingRecordInternal | null>;
  updateTitle(id: string, title: string): Promise<MeetingRecordInternal | null>;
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
}

export class InMemoryMeetingStore implements MeetingStore {
  private readonly records = new Map<string, MeetingRecordInternal>();

  async createMeeting(input: {
    id?: string;
    title: string;
    source: AudioSourceMode;
    startedAt?: number;
  }): Promise<MeetingRecordInternal> {
    const now = Date.now();
    const id = input.id?.trim() || randomUUID();
    const record: MeetingRecordInternal = {
      id,
      title: input.title.trim() || 'Untitled Meeting',
      source: input.source,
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

  async updateTitle(id: string, title: string): Promise<MeetingRecordInternal | null> {
    const rec = this.records.get(id);
    if (!rec) return null;
    rec.title = title.trim() || rec.title;
    rec.updatedAt = Date.now();
    return structuredClone(rec);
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
