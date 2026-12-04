export type AudioSourceMode = 'microphone' | 'tab' | 'combined';

export const SUPPORTED_LANGUAGES = [
  'auto',
  'en-US',
  'hi-IN',
  'es-ES',
  'fr-FR',
  'de-DE',
  'ja-JP',
] as const;

export type MeetingLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export const LANGUAGE_OPTIONS: ReadonlyArray<{ code: MeetingLanguage; label: string }> = [
  { code: 'auto', label: 'Auto-detect' },
  { code: 'en-US', label: 'English' },
  { code: 'hi-IN', label: 'Hindi' },
  { code: 'es-ES', label: 'Spanish' },
  { code: 'fr-FR', label: 'French' },
  { code: 'de-DE', label: 'German' },
  { code: 'ja-JP', label: 'Japanese' },
];

export function getLanguageLabel(code: MeetingLanguage | string | undefined): string {
  const found = LANGUAGE_OPTIONS.find((opt) => opt.code === code);
  return found ? found.label : 'Auto-detect';
}

export interface MeetingBookmark {
  id: string;
  timestampMs: number;
  label: string;
  createdAt: number;
}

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
  displayName?: string | null;
  uncertain: boolean;
}

export function getSpeakerDisplayName(
  speaker: Pick<Speaker, 'label' | 'displayName'>
): string {
  const custom = speaker.displayName?.trim();
  return custom || speaker.label;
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

export const DECISION_CATEGORIES = [
  'agreement',
  'commitment',
  'poll_result',
  'deviation',
] as const;

export type DecisionCategory = (typeof DECISION_CATEGORIES)[number];

export interface MeetingDecision {
  id: string;
  title: string;
  description: string;
  category?: DecisionCategory;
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
  confirmedAt?: number | null;
  verified: boolean;
}

export type WebhookExportFormat = 'generic' | 'jira' | 'ado';

export interface TaskPackPayload {
  version: 1;
  sourceMeetingTitle: string;
  exportedAt: number;
  actionItems: MeetingActionItem[];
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
  language: MeetingLanguage;
  bookmarks: MeetingBookmark[];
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
  language: MeetingLanguage;
  bookmarks: MeetingBookmark[];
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

export interface CrossMeetingCitation {
  meetingId: string;
  meetingTitle: string;
  segmentId: string;
  quote: string;
}

export interface CrossMeetingAskRequest {
  question: string;
  meetingIds: string[];
}

export interface CrossMeetingAskResponse {
  answer: string;
  citations: CrossMeetingCitation[];
  searchedMeetingCount: number;
  modelUsed: string;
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
 * Resolves a bookmark timestamp to the containing transcript segment,
 * or the nearest segment by interval distance when falling in a silence gap.
 */
export function findNearestSegmentId(
  segments: readonly TranscriptSegment[],
  timestampMs: number
): string | null {
  if (segments.length === 0) return null;

  let bestId = segments[0].id;
  let bestDist = Infinity;

  for (const seg of segments) {
    if (timestampMs >= seg.startMs && timestampMs <= seg.endMs) {
      return seg.id;
    }
    const dist =
      timestampMs < seg.startMs ? seg.startMs - timestampMs : timestampMs - seg.endMs;
    if (dist < bestDist) {
      bestDist = dist;
      bestId = seg.id;
    }
  }

  return bestId;
}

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
