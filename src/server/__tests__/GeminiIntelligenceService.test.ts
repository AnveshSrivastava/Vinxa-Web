import { describe, expect, it, vi } from 'vitest';
import type { TranscriptSegment } from '../../shared/protocol.js';
import {
  IntelligenceGenerationError,
  createIntelligenceService,
  type GeminiIntelligenceClientLike,
} from '../gemini/GeminiIntelligenceService.js';

const sampleSegments: TranscriptSegment[] = [
  {
    id: 'S1',
    seqIndex: 1,
    startMs: 0,
    endMs: 2000,
    text: 'We confirmed shipping on Friday.',
    speakerId: 'spk1',
    speakerLabel: 'Speaker 1',
    speakerUncertain: false,
    stage: 'final',
    isFinal: true,
  },
];

describe('GeminiIntelligenceService', () => {
  it('rejects empty transcript immediately', async () => {
    const client: GeminiIntelligenceClientLike = {
      modelName: 'gemini-3.5-flash',
      generateStructuredNotesJson: vi.fn(),
    };
    const svc = createIntelligenceService({ client, retryDelaysMs: [1] });
    await expect(svc.generateNotes([])).rejects.toMatchObject({
      code: 'EMPTY_TRANSCRIPT',
    });
    expect(client.generateStructuredNotesJson).not.toHaveBeenCalled();
  });

  it('retries malformed JSON once and returns evidence-verified notes on recovery', async () => {
    let calls = 0;
    const client: GeminiIntelligenceClientLike = {
      modelName: 'gemini-3.5-flash',
      generateStructuredNotesJson: vi.fn(async () => {
        calls++;
        if (calls === 1) {
          return { text: '{broken json' };
        }
        return {
          modelVersion: 'gemini-3.6-flash',
          text: JSON.stringify({
            summary: 'Confirmed Friday ship date.',
            keyPoints: ['Ship Friday'],
            decisions: [
              {
                id: 'd1',
                title: 'Ship Friday',
                description: 'Launch confirmed for Friday.',
                evidenceSegmentIds: ['S1', 'S999'],
              },
            ],
            actionItems: [],
            unresolvedIssues: [],
          }),
        };
      }),
    };

    const svc = createIntelligenceService({ client, retryDelaysMs: [5, 5] });
    const notes = await svc.generateNotes(sampleSegments);

    expect(calls).toBe(2);
    expect(notes.modelUsed).toBe('gemini-3.6-flash');
    expect(notes.decisions[0].evidenceSegmentIds).toEqual(['S1']);
    expect(notes.decisions[0].verified).toBe(true);
  });

  it('fails fast on 401 auth errors without retrying', async () => {
    const client: GeminiIntelligenceClientLike = {
      modelName: 'gemini-3.5-flash',
      generateStructuredNotesJson: vi.fn(async () => {
        throw Object.assign(new Error('Unauthorized'), { status: 401 });
      }),
    };
    const svc = createIntelligenceService({ client, retryDelaysMs: [5, 5] });

    await expect(svc.generateNotes(sampleSegments)).rejects.toBeInstanceOf(
      IntelligenceGenerationError
    );
    expect(client.generateStructuredNotesJson).toHaveBeenCalledTimes(1);
  });
});
