import http from 'node:http';
import express, { type Express } from 'express';
import { loadServerConfig, type ServerConfig } from './config.js';
import {
  createBatchTranscriptionService,
  createGeminiBatchClient,
  type BatchTranscriptionService,
} from './gemini/GeminiBatchTranscriptionService.js';
import {
  createGeminiLiveSessionFactory,
  type LiveSessionFactory,
} from './gemini/GeminiLiveService.js';
import { createMeetingsRouter } from './routes/meetings.js';
import { InMemoryMeetingStore, type MeetingStore } from './store/MeetingStore.js';
import { attachTranscribeGateway } from './ws/transcribeGateway.js';

export interface AppServerOptions {
  config?: ServerConfig;
  store?: MeetingStore;
  sessionFactory?: LiveSessionFactory | null;
  batchService?: BatchTranscriptionService | null;
  stopDrainMs?: number;
}

export function createExpressApp(options: {
  config: ServerConfig;
  store: MeetingStore;
  batchService: BatchTranscriptionService | null;
}): Express {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(options.config.geminiApiKey),
      liveModel: options.config.geminiLiveModel,
      liveMode: options.config.geminiLiveMode,
      batchModel: options.config.geminiBatchModel,
    });
  });

  app.use(
    '/api/meetings',
    createMeetingsRouter({
      store: options.store,
      batchService: options.batchService,
      tempAudioDir: options.config.tempAudioDir,
    })
  );

  return app;
}

export function createVinxaServer(options: AppServerOptions = {}) {
  const config = options.config ?? loadServerConfig();
  const store = options.store ?? new InMemoryMeetingStore();

  const sessionFactory =
    options.sessionFactory !== undefined
      ? options.sessionFactory
      : config.geminiApiKey
        ? createGeminiLiveSessionFactory({
            apiKey: config.geminiApiKey,
            model: config.geminiLiveModel,
            mode: config.geminiLiveMode,
          })
        : null;

  const batchService =
    options.batchService !== undefined
      ? options.batchService
      : config.geminiApiKey
        ? createBatchTranscriptionService({
            client: createGeminiBatchClient({
              apiKey: config.geminiApiKey,
              model: config.geminiBatchModel,
            }),
          })
        : null;

  const app = createExpressApp({ config, store, batchService });
  const httpServer = http.createServer(app);

  const wss = attachTranscribeGateway(httpServer, {
    sessionFactory,
    meetingStore: store,
    stopDrainMs: options.stopDrainMs,
  });

  const close = () =>
    new Promise<void>((resolve) => {
      for (const client of wss.clients) {
        client.terminate();
      }
      wss.close(() => {
        httpServer.close(() => resolve());
      });
    });

  return { app, httpServer, wss, config, store, close };
}
