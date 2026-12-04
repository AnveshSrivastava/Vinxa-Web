import { describe, expect, it } from 'vitest';
import { LiveTranscriptAssembler } from '../transcription/LiveTranscriptAssembler.js';

describe('LiveTranscriptAssembler', () => {
  it('assigns monotonic segment IDs and pause-aware timestamps for incremental finals', () => {
    const assembler = new LiveTranscriptAssembler();

    assembler.onAudioClock(500);
    const interim = assembler.onInterim('Hello team');
    expect(interim).toEqual({ text: 'Hello team', startMs: 500, endMs: 500 });

    assembler.onAudioClock(2_100);
    const first = assembler.onFinal('Hello team, let us review the timeline.');
    expect(first).toEqual({
      segment: {
        id: 'S1',
        seqIndex: 1,
        startMs: 500,
        endMs: 2_100,
        text: 'Hello team, let us review the timeline.',
        isFinal: true,
      },
    });

    assembler.onTurnComplete();
    assembler.onAudioClock(4_000);
    const second = assembler.onFinal('Agreed on Friday.');
    expect(second).toEqual({
      segment: {
        id: 'S2',
        seqIndex: 2,
        startMs: 4_000,
        endMs: 4_000,
        text: 'Agreed on Friday.',
        isFinal: true,
      },
    });
  });

  it('suppresses exact duplicate finals and ignores blank text', () => {
    const assembler = new LiveTranscriptAssembler();
    assembler.onAudioClock(1_000);
    expect(assembler.onFinal('   ')).toBeNull();
    expect(assembler.onInterim('  ')).toBeNull();

    const first = assembler.onFinal('Ship it Friday.');
    expect(first?.segment.id).toBe('S1');

    // Exact duplicate on next event
    expect(assembler.onFinal('Ship it Friday.')).toBeNull();
    expect(assembler.getSegments()).toHaveLength(1);
  });

  it('replaces active turn segment in-place when SMART mode revises utterance text', () => {
    const assembler = new LiveTranscriptAssembler();
    assembler.onAudioClock(200);
    const first = assembler.onFinal(
      'We confirmed that we will launch the updated dashboard on Friday and Rahul will prepare the prototype.'
    );
    expect(first?.segment.id).toBe('S1');

    // Phase 1 observed SMART revision within same turn before turnComplete
    assembler.onAudioClock(1_800);
    const revised = assembler.onFinal(
      'We confirmed that we will launch the updated dashboard on Wednesday and Rahul will prepare the prototype.'
    );

    expect(revised?.replacedSegmentId).toBe('S1');
    expect(revised?.segment.id).toBe('S1');
    expect(revised?.segment.startMs).toBe(200);
    expect(revised?.segment.endMs).toBe(1_800);
    expect(assembler.getSegments()).toHaveLength(1);

    // After turnComplete, new speech creates S2
    assembler.onTurnComplete();
    assembler.onAudioClock(3_000);
    const nextTurn = assembler.onFinal('Next topic please.');
    expect(nextTurn?.replacedSegmentId).toBeUndefined();
    expect(nextTurn?.segment.id).toBe('S2');
  });
});
