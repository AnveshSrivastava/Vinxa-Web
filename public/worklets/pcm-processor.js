const TARGET_SAMPLE_RATE = 16000;
const CHUNK_SAMPLE_COUNT = 1600; // 100ms at 16kHz (3200 bytes Int16)

class PcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.paused = false;
    this.stopped = false;
    this.sampleAccumulator = new Int16Array(CHUNK_SAMPLE_COUNT);
    this.accumulatedCount = 0;
    this.resampleCarry = 0;
    this.inputSum = 0;
    this.inputWeight = 0;

    this.port.onmessage = (event) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'setPaused') {
        this.paused = Boolean(data.paused);
        if (this.paused) {
          this.flushChunk(0);
          this.resampleCarry = 0;
          this.inputSum = 0;
          this.inputWeight = 0;
        }
      } else if (data.type === 'stop') {
        this.flushChunk(0);
        this.stopped = true;
      }
    };
  }

  flushChunk(rms) {
    if (this.accumulatedCount === 0) return;
    const out = this.sampleAccumulator.slice(0, this.accumulatedCount);
    this.accumulatedCount = 0;
    this.port.postMessage({ type: 'pcm', buffer: out.buffer, rms }, [out.buffer]);
  }

  pushInt16Sample(sample, rms) {
    this.sampleAccumulator[this.accumulatedCount++] = sample;
    if (this.accumulatedCount >= CHUNK_SAMPLE_COUNT) {
      this.flushChunk(rms);
    }
  }

  process(inputs) {
    if (this.stopped) return false;

    const input = inputs[0];
    if (!input || input.length === 0 || !input[0] || input[0].length === 0) {
      return true;
    }

    const channelCount = input.length;
    const frameCount = input[0].length;

    // Mix all input channels down to mono and compute RMS for UI signal verification
    let sumSquares = 0;
    const mono = new Float32Array(frameCount);
    for (let i = 0; i < frameCount; i++) {
      let sum = 0;
      for (let ch = 0; ch < channelCount; ch++) {
        sum += input[ch][i] || 0;
      }
      const sample = sum / channelCount;
      mono[i] = sample;
      sumSquares += sample * sample;
    }

    const rms = Math.sqrt(sumSquares / frameCount);

    if (this.paused) {
      this.port.postMessage({ type: 'level', rms: 0 });
      return true;
    }

    if (sampleRate === TARGET_SAMPLE_RATE) {
      for (let i = 0; i < frameCount; i++) {
        const clamped = Math.max(-1, Math.min(1, mono[i]));
        const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
        this.pushInt16Sample(int16, rms);
      }
      this.port.postMessage({ type: 'level', rms });
      return true;
    }

    // Box-filter downsampling from native AudioContext sampleRate (e.g. 48000/44100) to 16000Hz
    const ratio = sampleRate / TARGET_SAMPLE_RATE;
    for (let i = 0; i < frameCount; i++) {
      this.inputSum += mono[i];
      this.inputWeight += 1;
      if (this.inputWeight >= ratio) {
        const avg = this.inputSum / this.inputWeight;
        const clamped = Math.max(-1, Math.min(1, avg));
        const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
        this.pushInt16Sample(int16, rms);
        const overflow = this.inputWeight - ratio;
        this.inputSum = overflow > 0 ? avg * overflow : 0;
        this.inputWeight = overflow;
      }
    }

    this.port.postMessage({ type: 'level', rms });
    return true;
  }
}

registerProcessor('pcm-processor', PcmProcessor);
