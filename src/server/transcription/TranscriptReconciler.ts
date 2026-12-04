import type { Speaker, TranscriptSegment } from '../../shared/protocol.js';

export interface BatchWordTiming {
  word?: string;
  startOffset?: string;
  endOffset?: string;
}

export interface BatchTranscriptionPart {
  text?: string;
  speakerLabel?: string;
  startOffset?: string;
  words?: BatchWordTiming[];
  uncertain?: boolean;
}

export interface ReconciledTranscript {
  speakers: Speaker[];
  segments: TranscriptSegment[];
}

export function parseOffsetMs(raw?: string): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  if (trimmed.endsWith('ms')) {
    const val = Number.parseFloat(trimmed.slice(0, -2));
    return Number.isFinite(val) && val >= 0 ? Math.round(val) : null;
  }

  if (trimmed.endsWith('s')) {
    const val = Number.parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(val) && val >= 0 ? Math.round(val * 1000) : null;
  }

  const val = Number.parseFloat(trimmed);
  return Number.isFinite(val) && val >= 0 ? Math.round(val * 1000) : null;
}

function normalizeSpeakerKey(rawLabel?: string): string | null {
  const cleaned = rawLabel?.trim();
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  if (lower === 'unknown' || lower === 'uncertain' || lower === '?') {
    return null;
  }
  return cleaned;
}

/**
 * Converts raw Gemini batch transcription parts into normalized S1/S2 segments
 * and honest generic speaker labels (Speaker 1, Speaker 2, Unknown Speaker).
 */
export function reconcileBatchTranscription(
  meetingId: string,
  parts: readonly BatchTranscriptionPart[]
): ReconciledTranscript {
  const speakerMap = new Map<string, Speaker>();
  let unknownSpeaker: Speaker | null = null;
  let nextSpeakerNum = 1;

  const segments: TranscriptSegment[] = [];
  let prevEndMs = 0;

  for (const part of parts) {
    const text = (part.text ?? '').trim().replace(/\s+/g, ' ');
    if (!text) continue;

    const rawSpeakerKey = normalizeSpeakerKey(part.speakerLabel);
    let speaker: Speaker;
    let speakerUncertain = Boolean(part.uncertain);

    if (rawSpeakerKey) {
      let existing = speakerMap.get(rawSpeakerKey);
      if (!existing) {
        const idx = nextSpeakerNum++;
        existing = {
          id: `${meetingId}_spk_${idx}`,
          label: `Speaker ${idx}`,
          uncertain: false,
        };
        speakerMap.set(rawSpeakerKey, existing);
      }
      speaker = existing;
    } else {
      speakerUncertain = true;
      if (!unknownSpeaker) {
        unknownSpeaker = {
          id: `${meetingId}_spk_unknown`,
          label: 'Unknown Speaker',
          uncertain: true,
        };
      }
      speaker = unknownSpeaker;
    }

    const words = part.words ?? [];
    const firstWordStart = parseOffsetMs(words[0]?.startOffset);
    const partStart = parseOffsetMs(part.startOffset);
    const lastWordEnd = parseOffsetMs(words[words.length - 1]?.endOffset);

    const startMs = Math.max(prevEndMs, firstWordStart ?? partStart ?? prevEndMs);
    const endMs = Math.max(startMs, lastWordEnd ?? startMs);
    prevEndMs = endMs;

    const seqIndex = segments.length + 1;
    segments.push({
      id: `S${seqIndex}`,
      seqIndex,
      startMs,
      endMs,
      text,
      speakerId: speaker.id,
      speakerLabel: speaker.label,
      speakerUncertain,
      stage: 'final',
      isFinal: true,
    });
  }

  const speakers = Array.from(speakerMap.values());
  if (unknownSpeaker) {
    speakers.push(unknownSpeaker);
  }

  return { speakers, segments };
}
