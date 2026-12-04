import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI, Modality, AudioTranscriptionConfigMode } from '@google/genai';

function requireApiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    throw new Error('GEMINI_API_KEY is not set in environment or .env');
  }
  return key;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function runLiveTest(model: string, mode: AudioTranscriptionConfigMode) {
  const apiKey = requireApiKey();
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: 'v1beta' },
  });

  const pcmPath = path.resolve('fixtures/audio/speech_sample.pcm');
  const pcmBuffer = await fs.readFile(pcmPath);

  const interimEvents: Array<{ tMs: number; text: string }> = [];
  const finalEvents: Array<{ tMs: number; text: string; finished?: boolean }> = [];
  const rawContentKeys = new Set<string>();
  const otherEvents: string[] = [];

  let firstAudioSentAt = 0;
  let firstInterimAt: number | null = null;
  let firstFinalAt: number | null = null;
  let openResolve!: () => void;
  let closeResolve!: () => void;
  const opened = new Promise<void>((r) => (openResolve = r));
  const closed = new Promise<void>((r) => (closeResolve = r));

  const tConnectStart = Date.now();
  const session = await ai.live.connect({
    model,
    config: {
      responseModalities: [Modality.TEXT],
      inputAudioTranscription: {
        mode,
      },
    },
    callbacks: {
      onopen: () => {
        openResolve();
      },
      onmessage: (msg) => {
        const now = Date.now();
        if (msg.setupComplete) {
          otherEvents.push('setupComplete');
        }
        const sc = msg.serverContent;
        if (!sc) return;

        for (const k of Object.keys(sc)) {
          if ((sc as Record<string, unknown>)[k] !== undefined) {
            rawContentKeys.add(k);
          }
        }

        if (sc.interimInputTranscription?.text) {
          if (firstInterimAt === null && firstAudioSentAt > 0) {
            firstInterimAt = now - firstAudioSentAt;
          }
          interimEvents.push({
            tMs: firstAudioSentAt ? now - firstAudioSentAt : 0,
            text: sc.interimInputTranscription.text,
          });
        }

        if (sc.inputTranscription?.text) {
          if (firstFinalAt === null && firstAudioSentAt > 0) {
            firstFinalAt = now - firstAudioSentAt;
          }
          finalEvents.push({
            tMs: firstAudioSentAt ? now - firstAudioSentAt : 0,
            text: sc.inputTranscription.text,
            finished: sc.inputTranscription.finished,
          });
        }

        if (sc.modelTurn?.parts?.length) {
          const txt = sc.modelTurn.parts.map((p) => p.text ?? '').join('');
          if (txt.trim()) {
            otherEvents.push(`modelTurn:${txt.slice(0, 120)}`);
          }
        }
      },
      onerror: (err) => {
        otherEvents.push(`onerror:${err.message || 'unknown'}`);
      },
      onclose: (ev) => {
        otherEvents.push(`onclose:code=${ev.code}:reason=${ev.reason}`);
        closeResolve();
      },
    },
  });

  await opened;
  const connectLatencyMs = Date.now() - tConnectStart;

  // Stream 100ms chunks (16000 Hz * 2 bytes * 0.1s = 3200 bytes)
  const chunkSize = 3200;
  firstAudioSentAt = Date.now();
  for (let offset = 0; offset < pcmBuffer.length; offset += chunkSize) {
    const chunk = pcmBuffer.subarray(offset, offset + chunkSize);
    session.sendRealtimeInput({
      audio: {
        data: chunk.toString('base64'),
        mimeType: 'audio/pcm;rate=16000',
      },
    });
    await sleep(100);
  }

  // Signal end of audio stream and wait briefly for trailing transcription events
  session.sendRealtimeInput({ audioStreamEnd: true });
  await sleep(3000);
  session.close();
  await Promise.race([closed, sleep(1500)]);

  console.log(`\n=== Live Test (${model}, mode=${mode}) ===`);
  console.log(`Connect latency: ${connectLatencyMs} ms`);
  console.log(`Time to first interim: ${firstInterimAt ?? 'N/A'} ms`);
  console.log(`Time to first final:   ${firstFinalAt ?? 'N/A'} ms`);
  console.log(`Observed serverContent keys:`, Array.from(rawContentKeys));
  console.log(`Interim events count: ${interimEvents.length}`);
  console.log(`Sample interim events (first 5):`, interimEvents.slice(0, 5));
  console.log(`Final events count: ${finalEvents.length}`);
  console.log(`Final events:`, finalEvents);
  if (otherEvents.length > 0) {
    console.log(`Other events:`, otherEvents);
  }
}

async function main() {
  const model = process.env.GEMINI_LIVE_MODEL?.trim() || 'gemini-3.5-transcribe-live';
  await runLiveTest(model, AudioTranscriptionConfigMode.SMART);
  await runLiveTest(model, AudioTranscriptionConfigMode.VERBATIM);
}

main().catch((err) => {
  console.error('Live validation failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
