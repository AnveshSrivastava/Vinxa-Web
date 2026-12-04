import 'dotenv/config';

export type LiveTranscriptionMode = 'VERBATIM' | 'SMART';

export interface ServerConfig {
  port: number;
  geminiApiKey: string | null;
  geminiLiveModel: string;
  geminiLiveMode: LiveTranscriptionMode;
}

export function loadServerConfig(): ServerConfig {
  const portRaw = Number(process.env.PORT ?? '3001');
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 3001;

  const rawMode = process.env.GEMINI_LIVE_MODE?.trim().toUpperCase();
  const geminiLiveMode: LiveTranscriptionMode = rawMode === 'SMART' ? 'SMART' : 'VERBATIM';

  return {
    port,
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || null,
    geminiLiveModel: process.env.GEMINI_LIVE_MODEL?.trim() || 'gemini-3.5-transcribe-live',
    geminiLiveMode,
  };
}
