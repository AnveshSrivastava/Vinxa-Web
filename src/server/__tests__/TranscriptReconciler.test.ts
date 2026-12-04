import { describe, expect, it } from 'vitest';
import {
  parseOffsetMs,
  reconcileBatchTranscription,
} from '../transcription/TranscriptReconciler.js';

describe('TranscriptReconciler', () => {
  it('parses second and millisecond offset strings accurately', () => {
    expect(parseOffsetMs('0s')).toBe(0);
    expect(parseOffsetMs('4.600s')).toBe(4600);
    expect(parseOffsetMs('250ms')).toBe(250);
    expect(parseOffsetMs(undefined)).toBeNull();
  });

  it('maps multi-speaker turns, long pauses, and short utterances to Speaker 1 / Speaker 2', () => {
    const result = reconcileBatchTranscription('mtg-1', [
      {
        speakerLabel: 'spk:0',
        text: 'Can we lock in Friday?',
        words: [
          { word: 'Can', startOffset: '0s', endOffset: '0.2s' },
          { word: 'Friday?', startOffset: '1.2s', endOffset: '1.8s' },
        ],
      },
      {
        speakerLabel: 'spk:1',
        text: 'Yes.',
        words: [{ word: 'Yes.', startOffset: '7.5s', endOffset: '7.9s' }], // >5s pause + short utterance
      },
      {
        speakerLabel: 'spk:0',
        text: 'Great, confirmed.',
        words: [
          { word: 'Great,', startOffset: '8.2s', endOffset: '8.5s' },
          { word: 'confirmed.', startOffset: '8.6s', endOffset: '9.1s' },
        ],
      },
    ]);

    expect(result.speakers).toEqual([
      { id: 'mtg-1_spk_1', label: 'Speaker 1', uncertain: false },
      { id: 'mtg-1_spk_2', label: 'Speaker 2', uncertain: false },
    ]);
    expect(result.segments).toHaveLength(3);
    expect(result.segments[0]).toMatchObject({
      id: 'S1',
      seqIndex: 1,
      startMs: 0,
      endMs: 1800,
      speakerLabel: 'Speaker 1',
      speakerUncertain: false,
      stage: 'final',
    });
    expect(result.segments[1]).toMatchObject({
      id: 'S2',
      seqIndex: 2,
      startMs: 7500,
      endMs: 7900,
      speakerLabel: 'Speaker 2',
      speakerUncertain: false,
    });
    expect(result.segments[2]).toMatchObject({
      id: 'S3',
      seqIndex: 3,
      startMs: 8200,
      endMs: 9100,
      speakerLabel: 'Speaker 1',
    });
  });

  it('represents missing or uncertain speaker labels honestly as Unknown Speaker', () => {
    const result = reconcileBatchTranscription('mtg-2', [
      { speakerLabel: 'spk:0', text: 'First point.', words: [{ startOffset: '0s', endOffset: '1s' }] },
      { speakerLabel: '', text: 'Background comment.', words: [{ startOffset: '2s', endOffset: '3s' }] },
      { speakerLabel: 'spk:0', text: 'Marked uncertain.', uncertain: true },
    ]);

    expect(result.speakers).toEqual([
      { id: 'mtg-2_spk_1', label: 'Speaker 1', uncertain: false },
      { id: 'mtg-2_spk_unknown', label: 'Unknown Speaker', uncertain: true },
    ]);
    expect(result.segments[1]).toMatchObject({
      speakerLabel: 'Unknown Speaker',
      speakerUncertain: true,
    });
    expect(result.segments[2]).toMatchObject({
      speakerLabel: 'Speaker 1',
      speakerUncertain: true,
      startMs: 3000,
      endMs: 3000,
    });
  });

  it('skips blank turns cleanly', () => {
    const result = reconcileBatchTranscription('mtg-empty', [
      { speakerLabel: 'spk:0', text: '   ' },
      { speakerLabel: 'spk:0', text: '' },
    ]);
    expect(result.speakers).toEqual([]);
    expect(result.segments).toEqual([]);
  });
});
