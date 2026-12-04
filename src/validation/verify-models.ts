import 'dotenv/config';
import { GoogleGenAI } from '@google/genai';

function requireApiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    throw new Error('GEMINI_API_KEY is not set in environment or .env');
  }
  return key;
}

async function main() {
  const apiKey = requireApiKey();
  const ai = new GoogleGenAI({ apiKey });

  console.log('Querying accessible Gemini models...');
  const pager = await ai.models.list({ config: { pageSize: 100 } });

  const models: Array<{
    name?: string;
    displayName?: string;
    supportedActions?: string[];
  }> = [];

  for await (const m of pager) {
    models.push({
      name: m.name,
      displayName: m.displayName,
      supportedActions: m.supportedActions,
    });
  }

  console.log(`Total accessible models returned: ${models.length}`);

  const targets = [
    'gemini-3.5-transcribe-live',
    'gemini-3.5-transcribe',
    'gemini-2.5-flash',
    'gemini-2.5-pro',
    'gemini-3-flash',
    'gemini-3-pro',
    'gemini-live',
  ];

  console.log('\n--- Matching target & transcription/live/flash/pro models ---');
  const interesting = models.filter((m) => {
    const n = (m.name ?? '').toLowerCase();
    return (
      targets.some((t) => n.includes(t)) ||
      n.includes('transcribe') ||
      n.includes('live') ||
      n.includes('flash') ||
      n.includes('pro')
    );
  });

  for (const m of interesting) {
    console.log(
      `${m.name} | display="${m.displayName ?? ''}" | actions=${JSON.stringify(m.supportedActions ?? [])}`
    );
  }
}

main().catch((err) => {
  console.error('Model verification failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
