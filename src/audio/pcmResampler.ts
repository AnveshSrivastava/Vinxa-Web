export const TARGET_PCM_SAMPLE_RATE = 16_000;
export const PCM_CHUNK_SAMPLES = 1_600; // 100ms at 16kHz -> 3200 bytes

export function mixChannelsToMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  const frameCount = channels[0].length;
  if (channels.length === 1) return channels[0];

  const mono = new Float32Array(frameCount);
  for (let i = 0; i < frameCount; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels.length; ch++) {
      sum += channels[ch][i] ?? 0;
    }
    mono[i] = sum / channels.length;
  }
  return mono;
}

export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSquares = 0;
  for (let i = 0; i < samples.length; i++) {
    sumSquares += samples[i] * samples[i];
  }
  return Math.sqrt(sumSquares / samples.length);
}

export function floatToInt16(sample: number): number {
  const clamped = Math.max(-1, Math.min(1, sample));
  return clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
}

export function downsampleMonoToInt16(
  mono: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number = TARGET_PCM_SAMPLE_RATE
): Int16Array {
  if (mono.length === 0) return new Int16Array(0);
  if (inputSampleRate <= 0 || targetSampleRate <= 0) {
    throw new Error(`Invalid sample rates: input=${inputSampleRate}, target=${targetSampleRate}`);
  }

  if (inputSampleRate === targetSampleRate) {
    const out = new Int16Array(mono.length);
    for (let i = 0; i < mono.length; i++) {
      out[i] = floatToInt16(mono[i]);
    }
    return out;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const estimatedLength = Math.floor(mono.length / ratio) + 1;
  const out = new Int16Array(estimatedLength);
  let outIndex = 0;
  let sum = 0;
  let weight = 0;

  for (let i = 0; i < mono.length; i++) {
    sum += mono[i];
    weight += 1;
    if (weight >= ratio) {
      const avg = sum / weight;
      out[outIndex++] = floatToInt16(avg);
      const overflow = weight - ratio;
      sum = overflow > 0 ? avg * overflow : 0;
      weight = overflow;
    }
  }

  return out.subarray(0, outIndex);
}

export class PcmChunkAccumulator {
  private buffer: Int16Array;
  private count = 0;

  constructor(private readonly chunkSamples: number = PCM_CHUNK_SAMPLES) {
    this.buffer = new Int16Array(chunkSamples);
  }

  push(samples: Int16Array): ArrayBuffer[] {
    const emitted: ArrayBuffer[] = [];
    for (let i = 0; i < samples.length; i++) {
      this.buffer[this.count++] = samples[i];
      if (this.count >= this.chunkSamples) {
        emitted.push(this.buffer.slice(0, this.chunkSamples).buffer);
        this.count = 0;
      }
    }
    return emitted;
  }

  flush(): ArrayBuffer | null {
    if (this.count === 0) return null;
    const out = this.buffer.slice(0, this.count).buffer;
    this.count = 0;
    return out;
  }
}
