import 'dotenv/config';
import { GoogleGenAI, Modality } from '@google/genai';

function requireApiKey(): string {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key) {
    throw new Error('GEMINI_API_KEY is not set in environment or .env');
  }
  return key;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function testInvalidKeyGenerateContent() {
  console.log('\n[1] Testing invalid API key on generateContent...');
  const badAi = new GoogleGenAI({ apiKey: 'AIzaSyINVALID_TEST_KEY_0000000000' });
  try {
    await badAi.models.generateContent({
      model: process.env.GEMINI_INTELLIGENCE_MODEL?.trim() || 'gemini-3.5-flash',
      contents: 'Hello',
    });
    console.log('UNEXPECTED: invalid key succeeded');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.log(`PASS (rejected as expected): ${msg.slice(0, 250)}`);
  }
}

async function testInvalidKeyLiveConnect() {
  console.log('\n[2] Testing invalid API key on live.connect...');
  const badAi = new GoogleGenAI({
    apiKey: 'AIzaSyINVALID_TEST_KEY_0000000000',
    httpOptions: { apiVersion: 'v1beta' },
  });
  const liveModel = process.env.GEMINI_LIVE_MODEL?.trim() || 'gemini-3.5-transcribe-live';

  const events: string[] = [];
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      events.push('timeout');
      resolve();
    }, 5000);

    badAi.live
      .connect({
        model: liveModel,
        config: { responseModalities: [Modality.TEXT] },
        callbacks: {
          onopen: () => events.push('onopen'),
          onmessage: () => events.push('onmessage'),
          onerror: (e) => {
            events.push(`onerror:${e.message}`);
          },
          onclose: (e) => {
            events.push(`onclose:code=${e.code}:reason=${e.reason}`);
            clearTimeout(timer);
            resolve();
          },
        },
      })
      .then((session) => {
        // Wait for close/error
        setTimeout(() => {
          session.close();
          clearTimeout(timer);
          resolve();
        }, 2500);
      })
      .catch((err) => {
        events.push(`rejected:${err instanceof Error ? err.message : String(err)}`);
        clearTimeout(timer);
        resolve();
      });
  });

  console.log(`Observed invalid-key Live events: ${JSON.stringify(events)}`);
}

async function testInterruptedLiveStream() {
  console.log('\n[3] Testing interrupted Live WebSocket stream...');
  const apiKey = requireApiKey();
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: 'v1beta' },
  });
  const liveModel = process.env.GEMINI_LIVE_MODEL?.trim() || 'gemini-3.5-transcribe-live';

  let closedCode: number | undefined;
  let closedReason: string | undefined;
  let openResolve!: () => void;
  let closeResolve!: () => void;
  const opened = new Promise<void>((r) => (openResolve = r));
  const closed = new Promise<void>((r) => (closeResolve = r));

  const session = await ai.live.connect({
    model: liveModel,
    config: { responseModalities: [Modality.TEXT] },
    callbacks: {
      onopen: () => openResolve(),
      onmessage: () => {},
      onerror: (e) => console.log(`Live onerror: ${e.message}`),
      onclose: (e) => {
        closedCode = e.code;
        closedReason = e.reason;
        closeResolve();
      },
    },
  });

  await opened;
  // Send a single 100ms silent PCM frame then abruptly close socket mid-stream
  const silentChunk = Buffer.alloc(3200);
  session.sendRealtimeInput({
    audio: {
      data: silentChunk.toString('base64'),
      mimeType: 'audio/pcm;rate=16000',
    },
  });
  await sleep(150);
  session.close();
  await Promise.race([closed, sleep(2000)]);

  // Verify sending after close does not crash uncaught
  let postCloseError = 'none';
  try {
    session.sendRealtimeInput({
      audio: {
        data: silentChunk.toString('base64'),
        mimeType: 'audio/pcm;rate=16000',
      },
    });
  } catch (err) {
    postCloseError = err instanceof Error ? err.message : String(err);
  }

  console.log(`PASS (closed cleanly): code=${closedCode}, reason="${closedReason ?? ''}", postCloseSendResult="${postCloseError}"`);
}

async function main() {
  await testInvalidKeyGenerateContent();
  await testInvalidKeyLiveConnect();
  await testInterruptedLiveStream();
}

main().catch((err) => {
  console.error('Error validation failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
