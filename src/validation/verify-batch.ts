import 'dotenv/config';
import path from 'node:path';
import { GoogleGenAI, AudioTranscriptionConfigMode } from '@google/genai';

function requireApiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    throw new Error('GEMINI_API_KEY is not set in environment or .env');
  }
  return key;
}

async function main() {
  const apiKey = requireApiKey();
  const uploadClient = new GoogleGenAI({ apiKey });
  const batchClient = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: 'v1alpha' },
  });
  const model = process.env.GEMINI_BATCH_MODEL?.trim() || 'gemini-3.5-transcribe';
  const wavPath = path.resolve('fixtures/audio/two_speaker_sample.wav');

  console.log(`Uploading two-speaker audio fixture to Files API...`);
  const tUploadStart = Date.now();
  const uploaded = await uploadClient.files.upload({
    file: wavPath,
    config: { mimeType: 'audio/wav' },
  });
  const uploadLatencyMs = Date.now() - tUploadStart;
  console.log(`Uploaded file: name=${uploaded.name}, uri=${uploaded.uri}, uploadMs=${uploadLatencyMs}`);

  try {
    console.log(`\nRunning batch transcription with model=${model} (v1alpha, VERBATIM + diarization + wordTimestamp)...`);
    const tGenStart = Date.now();
    const response = await batchClient.models.generateContent({
      model,
      contents: [
        {
          fileData: {
            fileUri: uploaded.uri!,
            mimeType: 'audio/wav',
          },
        },
      ],
      config: {
        audioTranscriptionConfig: {
          mode: AudioTranscriptionConfigMode.VERBATIM,
          diarization: true,
          wordTimestamp: true,
        },
      },
    });
    const batchLatencyMs = Date.now() - tGenStart;

    console.log(`Batch transcription latency: ${batchLatencyMs} ms`);
    console.log(`Model version: ${response.modelVersion ?? 'N/A'}`);
    console.log(`Usage metadata:`, JSON.stringify(response.usageMetadata ?? null));

    const parts = response.candidates?.[0]?.content?.parts ?? [];
    const segments = parts
      .map((p) => (p as { audioTranscription?: { text?: string; speakerLabel?: string; words?: Array<{ word?: string; startOffset?: string; endOffset?: string }> } }).audioTranscription)
      .filter((t): t is NonNullable<typeof t> => Boolean(t));

    console.log(`Structured audioTranscription parts returned: ${segments.length}`);
    for (const [idx, seg] of segments.entries()) {
      const start = seg.words?.[0]?.startOffset ?? 'N/A';
      const end = seg.words?.[seg.words.length - 1]?.endOffset ?? 'N/A';
      console.log(`  [${idx + 1}] speaker=${seg.speakerLabel ?? 'unknown'} [${start} -> ${end}]: ${seg.text ?? ''}`);
    }
  } finally {
    if (uploaded.name) {
      await uploadClient.files.delete({ name: uploaded.name }).catch(() => {});
      console.log(`\nCleaned up uploaded file ${uploaded.name}`);
    }
  }
}

main().catch((err) => {
  console.error('Batch validation failed:', err instanceof Error ? err.message : err);
  if (err && typeof err === 'object' && 'status' in err) {
    console.error('Error status/details:', JSON.stringify(err));
  }
  process.exit(1);
});
