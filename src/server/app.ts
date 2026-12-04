import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type Express } from 'express';
import { loadServerConfig, type ServerConfig } from './config.js';
import {
  createBatchTranscriptionService,
  createGeminiBatchClient,
  type BatchTranscriptionService,
} from './gemini/GeminiBatchTranscriptionService.js';
import {
  createCrossMeetingQaService,
  createGeminiCrossMeetingQaClient,
  type CrossMeetingQaService,
} from './gemini/GeminiCrossMeetingQaService.js';
import {
  createGeminiIntelligenceClient,
  createIntelligenceService,
  type IntelligenceService,
} from './gemini/GeminiIntelligenceService.js';
import {
  createGeminiLiveSessionFactory,
  type LiveSessionFactory,
} from './gemini/GeminiLiveService.js';
import { createMeetingsRouter } from './routes/meetings.js';
import { createShareRouter } from './routes/share.js';
import type { MeetingStore } from './store/MeetingStore.js';
import { SqliteMeetingStore } from './store/SqliteMeetingStore.js';
import { attachTranscribeGateway } from './ws/transcribeGateway.js';

export interface AppServerOptions {
  config?: ServerConfig;
  store?: MeetingStore;
  sessionFactory?: LiveSessionFactory | null;
  batchService?: BatchTranscriptionService | null;
  intelligenceService?: IntelligenceService | null;
  crossMeetingQaService?: CrossMeetingQaService | null;
  stopDrainMs?: number;
  distDir?: string;
}

export function createExpressApp(options: {
  config: ServerConfig;
  store: MeetingStore;
  batchService: BatchTranscriptionService | null;
  intelligenceService: IntelligenceService | null;
  crossMeetingQaService?: CrossMeetingQaService | null;
  distDir?: string;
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
      intelligenceModel: options.config.geminiIntelligenceModel,
    });
  });

  app.use(
    '/api/meetings',
    createMeetingsRouter({
      store: options.store,
      batchService: options.batchService,
      intelligenceService: options.intelligenceService,
      crossMeetingQaService: options.crossMeetingQaService ?? null,
      tempAudioDir: options.config.tempAudioDir,
    })
  );

  app.use('/api/share', createShareRouter({ store: options.store }));

  // Any unknown API route returns JSON 404 instead of falling through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const distDir = options.distDir ?? path.resolve('dist');
  const indexHtml = path.join(distDir, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api(?:\/|$)|\/ws(?:\/|$)).*/, (_req, res) => {
      res.sendFile(indexHtml);
    });
  }

  return app;
}

export function createVinxaServer(options: AppServerOptions = {}) {
  const config = options.config ?? loadServerConfig();
  const store = options.store ?? new SqliteMeetingStore(config.databasePath);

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

  const intelligenceService =
    options.intelligenceService !== undefined
      ? options.intelligenceService
      : config.geminiApiKey
        ? createIntelligenceService({
            client: createGeminiIntelligenceClient({
              apiKey: config.geminiApiKey,
              model: config.geminiIntelligenceModel,
              thinkingLevel: config.geminiIntelligenceThinking,
            }),
          })
        : null;

  const crossMeetingQaService =
    options.crossMeetingQaService !== undefined
      ? options.crossMeetingQaService
      : config.geminiApiKey
        ? createCrossMeetingQaService({
            client: createGeminiCrossMeetingQaClient({
              apiKey: config.geminiApiKey,
              model: config.geminiIntelligenceModel,
              thinkingLevel: config.geminiIntelligenceThinking,
            }),
          })
        : null;

  const app = createExpressApp({
    config,
    store,
    batchService,
    intelligenceService,
    crossMeetingQaService,
    distDir: options.distDir,
  });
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
        httpServer.close(() => {
          store.close?.();
          resolve();
        });
      });
    });

  return { app, httpServer, wss, config, store, close };
}
