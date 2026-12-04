import { GoogleGenAI, Type, type Schema } from '@google/genai';
import { z } from 'zod';
import type {
  CrossMeetingAskResponse,
  CrossMeetingCitation,
  TranscriptSegment,
} from '../../shared/protocol.js';
import type { IntelligenceThinkingMode } from '../config.js';
import type { MeetingRecordInternal } from '../store/MeetingStore.js';
import {
  getHttpStatus,
  isRetryable,
  toSdkThinkingLevel,
} from './GeminiIntelligenceService.js';

export class CrossMeetingQaError extends Error {
  readonly code: 'NO_MEETINGS' | 'INVALID_RESPONSE' | 'TRANSIENT_FAILURE' | 'AUTH_ERROR';
  readonly retryable: boolean;

  constructor(
    code: CrossMeetingQaError['code'],
    message: string,
    options?: { retryable?: boolean; cause?: unknown }
  ) {
    super(message, { cause: options?.cause });
    this.name = 'CrossMeetingQaError';
    this.code = code;
    this.retryable = options?.retryable ?? false;
  }
}

export interface CrossMeetingQaService {
  answerQuestion(
    question: string,
    meetings: readonly MeetingRecordInternal[]
  ): Promise<CrossMeetingAskResponse>;
}

export interface GeminiCrossMeetingQaClientLike {
  readonly modelName: string;
  answerQuestionJson(prompt: string): Promise<{ text: string; modelVersion?: string }>;
}

export const RawCrossMeetingQaZodSchema = z.object({
  answer: z.string().trim().min(1),
  citations: z
    .array(
      z.object({
        meetingId: z.string().trim(),
        segmentId: z.string().trim(),
        quote: z.string().trim().optional().default(''),
      })
    )
    .optional()
    .default([]),
});

const CROSS_MEETING_QA_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    answer: { type: Type.STRING },
    citations: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          meetingId: { type: Type.STRING },
          segmentId: { type: Type.STRING },
          quote: { type: Type.STRING },
        },
        required: ['meetingId', 'segmentId', 'quote'],
      },
    },
  },
  required: ['answer', 'citations'],
};

function getActiveTranscript(meeting: MeetingRecordInternal): TranscriptSegment[] {
  return meeting.finalSegments.length > 0 ? meeting.finalSegments : meeting.liveSegments;
}

export function buildCrossMeetingQaPrompt(
  question: string,
  meetings: readonly MeetingRecordInternal[]
): string {
  const blocks = meetings.map((m) => {
    const segments = getActiveTranscript(m);
    const transcriptLines =
      segments.length === 0
        ? ['(No transcript segments recorded.)']
        : segments.map((s) => `[${s.id} | ${s.speakerLabel ?? 'Speaker'}] ${s.text}`);

    const decisionsBlock = m.notes?.decisions.length
      ? m.notes.decisions
          .map(
            (d) =>
              `- (${d.category ?? 'agreement'}) ${d.title}: ${d.description} [evidence: ${d.evidenceSegmentIds.join(', ')}]`
          )
          .join('\n')
      : 'None';

    return `=== MEETING id="${m.id}" title="${m.title}" date="${new Date(m.startedAt).toISOString()}" ===
Summary: ${m.notes?.summary ?? 'Not generated'}
Confirmed Decisions:
${decisionsBlock}
Transcript:
${transcriptLines.join('\n')}`;
  });

  return `You are a strict cross-meeting research assistant. Answer the user's question ONLY using facts explicitly stated in the provided meetings.

RULES:
1. GROUNDED ANSWER ONLY: Answer clearly and concisely based solely on the meeting transcripts and verified decisions below. If the meetings do not contain the answer, state that clearly.
2. STRICT CITATIONS: Every factual claim must be backed in "citations" using the exact "meetingId" and transcript "segmentId" (e.g. "S4") where the evidence appears, plus a short verbatim "quote". Never invent meeting IDs or segment IDs.
3. QUESTION:
${question.trim()}

MEETINGS (${meetings.length}):
${blocks.join('\n\n')}`;
}

export function filterVerifiedCitations(
  rawCitations: ReadonlyArray<{ meetingId: string; segmentId: string; quote?: string }>,
  meetings: readonly MeetingRecordInternal[]
): CrossMeetingCitation[] {
  const meetingMap = new Map<
    string,
    { title: string; segmentMap: Map<string, TranscriptSegment> }
  >();

  for (const m of meetings) {
    const segs = getActiveTranscript(m);
    meetingMap.set(m.id, {
      title: m.title,
      segmentMap: new Map(segs.map((s) => [s.id, s])),
    });
  }

  const seen = new Set<string>();
  const verified: CrossMeetingCitation[] = [];

  for (const c of rawCitations) {
    const mId = c.meetingId.trim();
    const sId = c.segmentId.trim();
    if (!mId || !sId) continue;

    const entry = meetingMap.get(mId);
    if (!entry) continue;

    const seg = entry.segmentMap.get(sId);
    if (!seg) continue;

    const dedupeKey = `${mId}::${sId}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    verified.push({
      meetingId: mId,
      meetingTitle: entry.title,
      segmentId: sId,
      quote: (c.quote ?? '').trim() || seg.text,
    });
  }

  return verified;
}

const DEFAULT_RETRY_DELAYS_MS = [800, 1800];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createGeminiCrossMeetingQaClient(options: {
  apiKey: string;
  model: string;
  thinkingLevel: IntelligenceThinkingMode;
}): GeminiCrossMeetingQaClientLike {
  const ai = new GoogleGenAI({ apiKey: options.apiKey });

  return {
    modelName: options.model,
    async answerQuestionJson(prompt: string) {
      const response = await ai.models.generateContent({
        model: options.model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: CROSS_MEETING_QA_SCHEMA,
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

export function createCrossMeetingQaService(options: {
  client: GeminiCrossMeetingQaClientLike;
  retryDelaysMs?: number[];
}): CrossMeetingQaService {
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;

  return {
    async answerQuestion(
      question: string,
      meetings: readonly MeetingRecordInternal[]
    ): Promise<CrossMeetingAskResponse> {
      if (meetings.length === 0) {
        throw new CrossMeetingQaError(
          'NO_MEETINGS',
          'None of the selected meetings were found or contained transcript data.',
          { retryable: false }
        );
      }

      const prompt = buildCrossMeetingQaPrompt(question, meetings);
      let lastErr: unknown;

      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        try {
          const { text, modelVersion } = await options.client.answerQuestionJson(prompt);
          if (!text.trim()) {
            throw new CrossMeetingQaError(
              'INVALID_RESPONSE',
              'Gemini returned an empty response for cross-meeting Q&A.',
              { retryable: true }
            );
          }

          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(text);
          } catch (parseErr) {
            throw new CrossMeetingQaError(
              'INVALID_RESPONSE',
              'Gemini returned malformed JSON for cross-meeting Q&A.',
              { retryable: true, cause: parseErr }
            );
          }

          const validated = RawCrossMeetingQaZodSchema.safeParse(parsedJson);
          if (!validated.success) {
            throw new CrossMeetingQaError(
              'INVALID_RESPONSE',
              `Cross-meeting Q&A failed schema validation: ${validated.error.issues[0]?.message ?? 'invalid structure'}`,
              { retryable: true }
            );
          }

          return {
            answer: validated.data.answer,
            citations: filterVerifiedCitations(validated.data.citations, meetings),
            searchedMeetingCount: meetings.length,
            modelUsed: modelVersion ?? options.client.modelName,
          };
        } catch (err) {
          lastErr = err;
          const status = getHttpStatus(err);
          if (status === 401 || status === 403) {
            throw new CrossMeetingQaError(
              'AUTH_ERROR',
              'Gemini API authentication failed during cross-meeting Q&A.',
              { retryable: false, cause: err }
            );
          }

          const canRetry =
            err instanceof CrossMeetingQaError ? err.retryable : isRetryable(err);
          if (!canRetry || attempt === retryDelays.length) {
            if (err instanceof CrossMeetingQaError) throw err;
            throw new CrossMeetingQaError(
              'TRANSIENT_FAILURE',
              err instanceof Error ? err.message : 'Cross-meeting Q&A failed.',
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
