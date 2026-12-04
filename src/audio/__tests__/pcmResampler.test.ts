import { describe, expect, it } from 'vitest';
import {
  PCM_CHUNK_SAMPLES,
  PcmChunkAccumulator,
  computeRms,
  downsampleMonoToInt16,
  mixChannelsToMono,
} from '../pcmResampler';

describe('pcmResampler', () => {
  it('mixes stereo channels down to mono accurately', () => {
    const left = new Float32Array([0.4, -0.4, 0.8]);
    const right = new Float32Array([0.0, 0.4, 0.4]);
    const mono = mixChannelsToMono([left, right]);
    expect(mono.length).toBe(3);
    expect(mono[0]).toBeCloseTo(0.2, 5);
    expect(mono[1]).toBeCloseTo(0.0, 5);
    expect(mono[2]).toBeCloseTo(0.6, 5);
  });

  it('downsamples 48kHz audio to 16kHz Int16 PCM without clipping', () => {
    const inputRate = 48_000;
    const durationSec = 0.5;
    const length = inputRate * durationSec;
    const mono = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      mono[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / inputRate);
    }

    const int16 = downsampleMonoToInt16(mono, inputRate, 16_000);
    expect(int16.length).toBe(8_000);
    let maxAbs = 0;
    for (let i = 0; i < int16.length; i++) {
      maxAbs = Math.max(maxAbs, Math.abs(int16[i]));
    }
    expect(maxAbs).toBeGreaterThan(10_000);
    expect(maxAbs).toBeLessThanOrEqual(20_000);
  });

  it('downsamples 44.1kHz audio to ~16kHz Int16 PCM', () => {
    const inputRate = 44_100;
    const mono = new Float32Array(44_100).fill(0.25);
    const int16 = downsampleMonoToInt16(mono, inputRate, 16_000);
    expect(int16.length).toBeGreaterThanOrEqual(15_990);
    expect(int16.length).toBeLessThanOrEqual(16_010);
    expect(int16[100]).toBeGreaterThan(8_000);
  });

  it('accumulates 1600-sample (3200-byte) chunks and flushes remainder', () => {
    const acc = new PcmChunkAccumulator(PCM_CHUNK_SAMPLES);
    const input = new Int16Array(3_500).fill(1234);
    const chunks = acc.push(input);
    expect(chunks.length).toBe(2);
    expect(chunks[0].byteLength).toBe(3_200);
    expect(chunks[1].byteLength).toBe(3_200);

    const remainder = acc.flush();
    expect(remainder).not.toBeNull();
    expect(remainder!.byteLength).toBe(300 * 2);
    expect(acc.flush()).toBeNull();
  });

  it('computes RMS signal level', () => {
    expect(computeRms(new Float32Array([0, 0, 0]))).toBe(0);
    expect(computeRms(new Float32Array([0.5, -0.5]))).toBeCloseTo(0.5, 5);
  });
});
