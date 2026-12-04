import 'dotenv/config';
import { GoogleGenAI, Type, type Schema } from '@google/genai';
import { z } from 'zod';

function requireApiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    throw new Error('GEMINI_API_KEY is not set in environment or .env');
  }
  return key;
}

const InsightsZodSchema = z.object({
  summary: z.string(),
  keyPoints: z.array(z.string()),
  decisions: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      description: z.string(),
      evidenceSegmentIds: z.array(z.string()),
    })
  ),
  actionItems: z.array(
    z.object({
      id: z.string(),
      task: z.string(),
      assignee: z.string().nullable(),
      deadline: z.string().nullable(),
      evidenceSegmentIds: z.array(z.string()),
    })
  ),
  unresolvedIssues: z.array(
    z.object({
      id: z.string(),
      issue: z.string(),
      evidenceSegmentIds: z.array(z.string()),
    })
  ),
});

const geminiResponseSchema: Schema = {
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
          evidenceSegmentIds: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['id', 'title', 'description', 'evidenceSegmentIds'],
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

const sampleTranscript = [
  '[S1] Speaker 1: Let us review the dashboard redesign and Q1 mobile release.',
  '[S2] Speaker 2: We could launch the mobile beta on January 15.',
  '[S3] Speaker 1: Let us discuss the mobile beta date next week after QA finishes.',
  '[S4] Speaker 2: Agreed on holding off on the mobile date. What about the redesigned dashboard?',
  '[S5] Speaker 1: We are all aligned: proceed with the redesigned dashboard and ship it this Friday.',
  '[S6] Speaker 2: Sounds good. Rahul will prepare the revised dashboard prototype by Wednesday.',
  '[S7] Speaker 1: Also someone needs to audit the legacy analytics tags, though we have not assigned an owner or date yet.',
  '[S8] Speaker 2: One more thing, should we deprecate the old CSV export? Let us reject deprecating it for now and keep it active.',
].join('\n');

async function main() {
  const apiKey = requireApiKey();
  const ai = new GoogleGenAI({ apiKey });
  const model = process.env.GEMINI_INTELLIGENCE_MODEL?.trim() || 'gemini-3.5-flash';

  const prompt = `Analyze the following transcript and extract structured meeting intelligence.
Rules:
1. Only mark confirmed agreements as "decisions". Never include unapproved proposals, discussions, or rejected ideas as confirmed decisions.
2. Put unresolved topics in "unresolvedIssues".
3. For "actionItems", set "assignee" or "deadline" to null if not explicitly stated. Never invent owners or deadlines.
4. Every decision, action item, and unresolved issue MUST cite exact segment IDs from the transcript (e.g., "S5", "S6") in "evidenceSegmentIds".

Transcript:
${sampleTranscript}`;

  const t0 = Date.now();
  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: geminiResponseSchema,
    },
  });
  const latencyMs = Date.now() - t0;

  console.log(`Structured generation model: ${model} (reported: ${response.modelVersion ?? 'N/A'})`);
  console.log(`Latency: ${latencyMs} ms`);
  const rawText = response.text ?? '';
  const parsedJson = JSON.parse(rawText);
  const validated = InsightsZodSchema.parse(parsedJson);

  const validSegmentIds = new Set(['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8']);
  const allRefsValid = [
    ...validated.decisions.map((d) => d.evidenceSegmentIds),
    ...validated.actionItems.map((a) => a.evidenceSegmentIds),
    ...validated.unresolvedIssues.map((u) => u.evidenceSegmentIds),
  ].every((refs) => refs.length > 0 && refs.every((id) => validSegmentIds.has(id)));

  console.log(`Zod schema valid: true`);
  console.log(`All cited evidenceSegmentIds exist in transcript: ${allRefsValid}`);
  console.log(`Parsed output:\n${JSON.stringify(validated, null, 2)}`);
}

main().catch((err) => {
  console.error('Structured validation failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
