import http from 'node:http';
import express, { type Express } from 'express';
import { loadServerConfig, type ServerConfig } from './config.js';
import {
  createGeminiLiveSessionFactory,
  type LiveSessionFactory,
} from './gemini/GeminiLiveService.js';
import { attachTranscribeGateway } from './ws/transcribeGateway.js';

export interface AppServerOptions {
  config?: ServerConfig;
  sessionFactory?: LiveSessionFactory | null;
  stopDrainMs?: number;
}

export function createExpressApp(config: ServerConfig): Express {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(config.geminiApiKey),
      liveModel: config.geminiLiveModel,
      liveMode: config.geminiLiveMode,
    });
  });

  return app;
}

export function createVinxaServer(options: AppServerOptions = {}) {
  const config = options.config ?? loadServerConfig();
  const app = createExpressApp(config);
  const httpServer = http.createServer(app);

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

  const wss = attachTranscribeGateway(httpServer, {
    sessionFactory,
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

  return { app, httpServer, wss, config, close };
}
