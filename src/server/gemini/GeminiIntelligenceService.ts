import { GoogleGenAI, ThinkingLevel, Type, type Schema } from '@google/genai';
import {
  getLanguageLabel,
  type MeetingLanguage,
  type MeetingNotes,
  type TranscriptSegment,
} from '../../shared/protocol.js';
import type { IntelligenceThinkingMode } from '../config.js';
import {
  RawIntelligenceZodSchema,
  validateAndNormalizeNotes,
} from '../intelligence/EvidenceValidator.js';

export class IntelligenceGenerationError extends Error {
  readonly code: 'EMPTY_TRANSCRIPT' | 'INVALID_RESPONSE' | 'TRANSIENT_FAILURE' | 'AUTH_ERROR';
  readonly retryable: boolean;

  constructor(
    code: IntelligenceGenerationError['code'],
    message: string,
    options?: { retryable?: boolean; cause?: unknown }
  ) {
    super(message, { cause: options?.cause });
    this.name = 'IntelligenceGenerationError';
    this.code = code;
    this.retryable = options?.retryable ?? false;
  }
}

export interface IntelligenceService {
  generateNotes(
    segments: readonly TranscriptSegment[],
    options?: { language?: MeetingLanguage }
  ): Promise<MeetingNotes>;
}

export interface GeminiIntelligenceClientLike {
  readonly modelName: string;
  generateStructuredNotesJson(prompt: string): Promise<{ text: string; modelVersion?: string }>;
}

const INTELLIGENCE_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    summary: { type: Type.STRING },
    keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
    decisions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          category: {
            type: Type.STRING,
            enum: ['agreement', 'commitment', 'poll_result', 'deviation'],
          },
          evidenceSegmentIds: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['id', 'title', 'description', 'category', 'evidenceSegmentIds'],
      },
    },
    actionItems: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          task: { type: Type.STRING },
          assignee: { type: Type.STRING, nullable: true },
          deadline: { type: Type.STRING, nullable: true },
          evidenceSegmentIds: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['id', 'task', 'assignee', 'deadline', 'evidenceSegmentIds'],
      },
    },
    unresolvedIssues: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          issue: { type: Type.STRING },
          evidenceSegmentIds: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['id', 'issue', 'evidenceSegmentIds'],
      },
    },
  },
  required: ['summary', 'keyPoints', 'decisions', 'actionItems', 'unresolvedIssues'],
};

function formatTime(ms: number): string {
  const sec = Math.floor(ms / 1000);
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function buildIntelligencePrompt(
  segments: readonly TranscriptSegment[],
  language?: MeetingLanguage
): string {
  const lines = segments.map((seg) => {
    const speaker = seg.speakerLabel ?? 'Speaker';
    return `[${seg.id}] ${speaker} (${formatTime(seg.startMs)}-${formatTime(seg.endMs)}): ${seg.text}`;
  });

  const languageLine =
    language && language !== 'auto'
      ? `\n5. LANGUAGE CONTEXT: Primary meeting language is ${getLanguageLabel(language)} (${language}). Preserve proper names, technical terms, and transcript meaning faithfully.`
      : '';

  return `You are a strict meeting intelligence analyst. Extract accurate, evidence-backed structured notes from the transcript below.

RULES:
1. CONFIRMED DECISIONS & OUTCOMES ONLY: Only put explicit, agreed-upon outcomes in "decisions".
   - Do NOT put unapproved proposals, suggestions ("we could...", "what if..."), or deferred topics ("let's discuss next week") into "decisions".
   - Do NOT put rejected proposals into "decisions" unless the agreement is explicitly that an option was rejected/kept unchanged and clearly labeled as a rejection/retention decision; better yet, place rejected or debated options without final resolution in "unresolvedIssues" or "keyPoints" when ambiguous.
   - Classify each entry's "category" accurately:
     * "agreement" — a standard confirmed team decision or consensus.
     * "commitment" — a speaker or group explicitly committing to a policy, SLA, budget, or deliverable promise.
     * "poll_result" — a vote or majority preference tally captured during the meeting.
     * "deviation" — an explicit change of plan, pivot, or approved exception from a prior rule/plan.
2. CONTRADICTIONS: If speakers contradict each other or change their mind, follow only the final explicit consensus if reached; if left contradictory or unsettled, place it in "unresolvedIssues" instead of "decisions".
3. ACTION ITEMS: Extract concrete follow-up tasks.
   - Set "assignee" to null if no owner is explicitly named. Never guess or invent an owner.
   - Set "deadline" to null if no due date or timeframe is explicitly stated. Never invent a deadline.
4. EVIDENCE CITATIONS: Every entry in "decisions", "actionItems", and "unresolvedIssues" MUST cite the exact transcript segment IDs (e.g. "S4", "S7") that directly support it in "evidenceSegmentIds". Never invent segment IDs.${languageLine}

Transcript:
${lines.join('\n')}`;
}

export function toSdkThinkingLevel(mode: IntelligenceThinkingMode): ThinkingLevel {
  if (mode === 'MINIMAL') return ThinkingLevel.MINIMAL;
  if (mode === 'MEDIUM') return ThinkingLevel.MEDIUM;
  return ThinkingLevel.LOW;
}

export function getHttpStatus(err: unknown): number | null {
  if (err && typeof err === 'object' && 'status' in err && typeof err.status === 'number') {
    return err.status;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('"code":503') || msg.includes('UNAVAILABLE')) return 503;
  if (msg.includes('"code":429') || msg.includes('RESOURCE_EXHAUSTED')) return 429;
  if (msg.includes('"code":401') || msg.includes('"code":403')) return 401;
  return null;
}

export function isRetryable(err: unknown): boolean {
  const status = getHttpStatus(err);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return msg.includes('econnreset') || msg.includes('etimedout') || msg.includes('fetch failed');
}

const DEFAULT_RETRY_DELAYS_MS = [800, 1800];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createGeminiIntelligenceClient(options: {
  apiKey: string;
  model: string;
  thinkingLevel: IntelligenceThinkingMode;
}): GeminiIntelligenceClientLike {
  const ai = new GoogleGenAI({ apiKey: options.apiKey });

  return {
    modelName: options.model,
    async generateStructuredNotesJson(prompt: string) {
      const response = await ai.models.generateContent({
        model: options.model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: INTELLIGENCE_RESPONSE_SCHEMA,
          thinkingConfig: {
            thinkingLevel: toSdkThinkingLevel(options.thinkingLevel),
          },
        },
      });
      return {
        text: response.text ?? '',
        modelVersion: response.modelVersion,
      };
    },
  };
}

export function createIntelligenceService(options: {
  client: GeminiIntelligenceClientLike;
  retryDelaysMs?: number[];
}): IntelligenceService {
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;

  return {
    async generateNotes(
      segments: readonly TranscriptSegment[],
      genOptions?: { language?: MeetingLanguage }
    ): Promise<MeetingNotes> {
      if (segments.length === 0) {
        throw new IntelligenceGenerationError(
          'EMPTY_TRANSCRIPT',
          'Cannot generate meeting intelligence from an empty transcript.',
          { retryable: false }
        );
      }

      const validSegmentIds = new Set(segments.map((s) => s.id));
      const prompt = buildIntelligencePrompt(segments, genOptions?.language);

      let lastErr: unknown;
      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        try {
          const { text, modelVersion } = await options.client.generateStructuredNotesJson(prompt);
          if (!text.trim()) {
            throw new IntelligenceGenerationError(
              'INVALID_RESPONSE',
              'Gemini returned an empty response for meeting intelligence.',
              { retryable: true }
            );
          }

          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(text);
          } catch (parseErr) {
            throw new IntelligenceGenerationError(
              'INVALID_RESPONSE',
              'Gemini returned malformed JSON for meeting intelligence.',
              { retryable: true, cause: parseErr }
            );
          }

          const validated = RawIntelligenceZodSchema.safeParse(parsedJson);
          if (!validated.success) {
            throw new IntelligenceGenerationError(
              'INVALID_RESPONSE',
              `Structured intelligence failed schema validation: ${validated.error.issues[0]?.message ?? 'invalid structure'}`,
              { retryable: true }
            );
          }

          return validateAndNormalizeNotes(
            validated.data,
            validSegmentIds,
            modelVersion ?? options.client.modelName
          );
        } catch (err) {
          lastErr = err;
          const status = getHttpStatus(err);
          if (status === 401 || status === 403) {
            throw new IntelligenceGenerationError(
              'AUTH_ERROR',
              'Gemini API authentication failed during intelligence generation.',
              { retryable: false, cause: err }
            );
          }

          const canRetry =
            err instanceof IntelligenceGenerationError ? err.retryable : isRetryable(err);
          if (!canRetry || attempt === retryDelays.length) {
            if (err instanceof IntelligenceGenerationError) throw err;
            throw new IntelligenceGenerationError(
              'TRANSIENT_FAILURE',
              err instanceof Error ? err.message : 'Meeting intelligence generation failed.',
              { retryable: true, cause: err }
            );
          }
          await sleep(retryDelays[attempt]);
        }
      }

      throw lastErr;
    },
  };
}
