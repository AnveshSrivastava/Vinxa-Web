export type AudioSourceMode = 'microphone' | 'tab' | 'combined';

export type MeetingStatus =
  | 'recording'
  | 'processing'
  | 'completed'
  | 'partial'
  | 'failed';

export type ProcessingStage =
  | 'uploading'
  | 'batch_transcribing'
  | 'generating_insights'
  | 'done'
  | null;

export interface LiveTranscriptSegment {
  id: string;
  seqIndex: number;
  startMs: number;
  endMs: number;
  text: string;
  isFinal: true;
}

export interface Speaker {
  id: string;
  label: string;
  uncertain: boolean;
}

export interface TranscriptSegment {
  id: string;
  seqIndex: number;
  startMs: number;
  endMs: number;
  text: string;
  speakerId: string | null;
  speakerLabel?: string;
  speakerUncertain: boolean;
  stage: 'live' | 'final';
  isFinal: boolean;
}

export interface MeetingDecision {
  id: string;
  title: string;
  description: string;
  evidenceSegmentIds: string[];
  verified: boolean;
}

export interface MeetingActionItem {
  id: string;
  task: string;
  assignee: string | null;
  deadline: string | null;
  evidenceSegmentIds: string[];
  status: 'pending' | 'completed';
  verified: boolean;
}

export interface UnresolvedIssue {
  id: string;
  issue: string;
  evidenceSegmentIds: string[];
  verified: boolean;
}

export interface MeetingNotes {
  summary: string;
  keyPoints: string[];
  decisions: MeetingDecision[];
  actionItems: MeetingActionItem[];
  unresolvedIssues: UnresolvedIssue[];
  modelUsed: string;
  generatedAt: number;
}

export interface MeetingDto {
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
  audioDeletedAt: number | null;
  shareToken: string | null;
  canRetry: boolean;
  canAnalyze: boolean;
  speakers: Speaker[];
  transcript: TranscriptSegment[];
  liveFallbackSegments: TranscriptSegment[];
  notes: MeetingNotes | null;
}

export interface SharedMeetingDto {
  title: string;
  source: AudioSourceMode;
  status: MeetingStatus;
  startedAt: number;
  endedAt: number | null;
  durationMs: number;
  speakers: Speaker[];
  transcript: TranscriptSegment[];
  notes: MeetingNotes | null;
  shared: true;
}

export interface ShareLinkResponse {
  shareToken: string;
  sharePath: string;
}

export type LiveConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'degraded'
  | 'stopped';

export type ClientWsControlMessage =
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'stop' };

export type ServerWsMessage =
  | { type: 'ready'; meetingId: string }
  | { type: 'interim'; text: string; startMs: number; endMs: number }
  | { type: 'final'; segment: LiveTranscriptSegment; replacedSegmentId?: string }
  | { type: 'status'; state: LiveConnectionState; detail?: string }
  | { type: 'error'; code: string; message: string; recoverable: boolean };

/**
 * Encodes a 4-byte uint32LE elapsedMs header followed by raw 16kHz Int16 PCM bytes.
 */
export function encodePcmFrame(elapsedMs: number, pcmBuffer: ArrayBuffer): ArrayBuffer {
  const clampedMs = Math.max(0, Math.floor(elapsedMs));
  const out = new Uint8Array(4 + pcmBuffer.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, clampedMs, true);
  out.set(new Uint8Array(pcmBuffer), 4);
  return out.buffer;
}

export function decodePcmFrame(frame: Uint8Array): { elapsedMs: number; pcm: Uint8Array } | null {
  if (frame.byteLength <= 4) return null;
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const elapsedMs = view.getUint32(0, true);
  const pcm = frame.subarray(4);
  return { elapsedMs, pcm };
}
