import 'dotenv/config';
import path from 'node:path';

export type LiveTranscriptionMode = 'VERBATIM' | 'SMART';
export type IntelligenceThinkingMode = 'MINIMAL' | 'LOW' | 'MEDIUM';

export interface ServerConfig {
  port: number;
  geminiApiKey: string | null;
  geminiLiveModel: string;
  geminiLiveMode: LiveTranscriptionMode;
  geminiBatchModel: string;
  geminiIntelligenceModel: string;
  geminiIntelligenceThinking: IntelligenceThinkingMode;
  tempAudioDir: string;
  databasePath: string;
}

export function loadServerConfig(): ServerConfig {
  const portRaw = Number(process.env.PORT ?? '3001');
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 3001;

  const rawMode = process.env.GEMINI_LIVE_MODE?.trim().toUpperCase();
  const geminiLiveMode: LiveTranscriptionMode = rawMode === 'SMART' ? 'SMART' : 'VERBATIM';

  const rawThinking = process.env.GEMINI_INTELLIGENCE_THINKING?.trim().toUpperCase();
  const geminiIntelligenceThinking: IntelligenceThinkingMode =
    rawThinking === 'MINIMAL' || rawThinking === 'MEDIUM' ? rawThinking : 'LOW';

  const rawDbPath = process.env.DATABASE_PATH?.trim() || 'storage/vinxa.db';
  const databasePath = rawDbPath === ':memory:' ? ':memory:' : path.resolve(rawDbPath);

  return {
    port,
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || null,
    geminiLiveModel: process.env.GEMINI_LIVE_MODEL?.trim() || 'gemini-3.5-transcribe-live',
    geminiLiveMode,
    geminiBatchModel: process.env.GEMINI_BATCH_MODEL?.trim() || 'gemini-3.5-transcribe',
    geminiIntelligenceModel: process.env.GEMINI_INTELLIGENCE_MODEL?.trim() || 'gemini-3.5-flash',
    geminiIntelligenceThinking,
    tempAudioDir: path.resolve(process.env.TEMP_AUDIO_DIR?.trim() || 'storage/temp'),
    databasePath,
  };
}
