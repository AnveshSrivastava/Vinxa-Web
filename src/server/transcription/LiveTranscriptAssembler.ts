import type { LiveTranscriptSegment } from '../../shared/protocol.js';

function normalizeText(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

function sharedLeadingWordCount(a: string, b: string): number {
  const wordsA = a.toLowerCase().split(' ').filter(Boolean);
  const wordsB = b.toLowerCase().split(' ').filter(Boolean);
  const minLen = Math.min(wordsA.length, wordsB.length);
  let shared = 0;
  for (let i = 0; i < minLen; i++) {
    if (wordsA[i] !== wordsB[i]) break;
    shared++;
  }
  return shared;
}

function isSameTurnRevision(prevText: string, nextText: string): boolean {
  const prevLower = prevText.toLowerCase();
  const nextLower = nextText.toLowerCase();
  if (nextLower.startsWith(prevLower) || prevLower.startsWith(nextLower)) {
    return true;
  }
  const prevWords = prevLower.split(' ').filter(Boolean).length;
  const nextWords = nextLower.split(' ').filter(Boolean).length;
  const minLen = Math.min(prevWords, nextWords);
  if (minLen === 0) return false;
  const shared = sharedLeadingWordCount(prevText, nextText);
  return shared >= 4 || shared / minLen >= 0.5;
}

export interface InterimUpdate {
  text: string;
  startMs: number;
  endMs: number;
}

export interface FinalCommitResult {
  segment: LiveTranscriptSegment;
  replacedSegmentId?: string;
}

/**
 * Maintains ordered, deduplicated live transcript segments with pause-aware elapsed timestamps.
 * Accounts for Phase 1 observed behaviors in both VERBATIM (incremental) and SMART (turn-revision) modes.
 */
export class LiveTranscriptAssembler {
  private readonly segments: LiveTranscriptSegment[] = [];
  private nextSeq = 1;
  private latestClockMs = 0;
  private activeTurnStartMs: number | null = null;
  private activeTurnSegmentId: string | null = null;

  onAudioClock(elapsedMs: number): void {
    const safeMs = Math.max(this.latestClockMs, Math.floor(elapsedMs));
    this.latestClockMs = safeMs;
    if (this.activeTurnStartMs === null) {
      this.activeTurnStartMs = safeMs;
    }
  }

  onInterim(rawText: string): InterimUpdate | null {
    const text = normalizeText(rawText);
    if (!text) return null;

    if (this.activeTurnStartMs === null) {
      this.activeTurnStartMs = this.latestClockMs;
    }

    const startMs = this.activeTurnStartMs;
    const endMs = Math.max(startMs, this.latestClockMs);
    return { text, startMs, endMs };
  }

  onFinal(rawText: string): FinalCommitResult | null {
    const text = normalizeText(rawText);
    if (!text) return null;

    const last = this.segments[this.segments.length - 1];
    const nowMs = this.latestClockMs;

    // 1. Suppress exact duplicate of the last committed segment (or exact trailing overlap)
    if (last && last.text.toLowerCase() === text.toLowerCase()) {
      return null;
    }

    // 2. If Gemini revised/extended the active turn's committed segment (observed in SMART mode),
    // update that segment in-place rather than creating duplicate entries.
    if (
      last &&
      this.activeTurnSegmentId === last.id &&
      isSameTurnRevision(last.text, text)
    ) {
      const updated: LiveTranscriptSegment = {
        ...last,
        text,
        endMs: Math.max(last.startMs, nowMs),
      };
      this.segments[this.segments.length - 1] = updated;
      return { segment: updated, replacedSegmentId: last.id };
    }

    // 3. Commit a fresh segment
    const startMs = Math.min(this.activeTurnStartMs ?? nowMs, nowMs);
    const endMs = Math.max(startMs, nowMs);
    const seqIndex = this.nextSeq++;
    const segment: LiveTranscriptSegment = {
      id: `S${seqIndex}`,
      seqIndex,
      startMs,
      endMs,
      text,
      isFinal: true,
    };

    this.segments.push(segment);
    this.activeTurnSegmentId = segment.id;
    this.activeTurnStartMs = nowMs;
    return { segment };
  }

  onTurnComplete(): void {
    this.activeTurnSegmentId = null;
    this.activeTurnStartMs = null;
  }

  getSegments(): readonly LiveTranscriptSegment[] {
    return this.segments;
  }
}
