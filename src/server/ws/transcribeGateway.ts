import type { IncomingMessage } from 'node:http';
import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import {
  decodePcmFrame,
  type ClientWsControlMessage,
  type ServerWsMessage,
} from '../../shared/protocol.js';
import type { LiveSessionFactory, LiveTranscriptionSession } from '../gemini/GeminiLiveService.js';
import type { MeetingStore } from '../store/MeetingStore.js';
import { LiveTranscriptAssembler } from '../transcription/LiveTranscriptAssembler.js';

const WS_PATH_REGEX = /^\/ws\/transcribe\/([A-Za-z0-9_-]{1,128})$/;
const MAX_PRECONNECT_CHUNKS = 30;

export interface TranscribeGatewayOptions {
  sessionFactory: LiveSessionFactory | null;
  meetingStore?: MeetingStore;
  stopDrainMs?: number;
}

function sendJson(ws: WebSocket, payload: ServerWsMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function rawDataToUint8Array(data: RawData): Uint8Array {
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (Array.isArray(data)) {
    return Buffer.concat(data);
  }
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

export function attachTranscribeGateway(
  httpServer: HttpServer,
  options: TranscribeGatewayOptions
): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });
  const stopDrainMs = options.stopDrainMs ?? 1200;

  httpServer.on('upgrade', (req: IncomingMessage, socket, head) => {
    const pathname = (req.url ?? '').split('?')[0];
    const match = WS_PATH_REGEX.exec(pathname);
    if (!match) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, match[1]);
    });
  });

  wss.on('connection', (ws: WebSocket, _req: IncomingMessage, meetingId: string) => {
    if (!options.sessionFactory) {
      sendJson(ws, {
        type: 'error',
        code: 'MISSING_API_KEY',
        message: 'Server GEMINI_API_KEY is not configured.',
        recoverable: false,
      });
      sendJson(ws, { type: 'status', state: 'degraded', detail: 'Missing server API key' });
      ws.close(1011, 'Gemini API key not configured');
      return;
    }

    const sessionFactory = options.sessionFactory;
    const assembler = new LiveTranscriptAssembler();

    let upstream: LiveTranscriptionSession | null = null;
    let upstreamConnecting = false;
    let upstreamClosedUnexpectedly = false;
    let clientStopped = false;
    let isPaused = false;
    let stopTimer: NodeJS.Timeout | null = null;
    const preconnectQueue: Uint8Array[] = [];

    const openUpstream = async () => {
      if (upstream || upstreamConnecting || clientStopped) return;
      upstreamConnecting = true;
      upstreamClosedUnexpectedly = false;

      try {
        const meeting = options.meetingStore
          ? await options.meetingStore.getMeeting(meetingId)
          : null;
        const session = await sessionFactory(
          {
            onInterim: (text) => {
            const interim = assembler.onInterim(text);
            if (interim) {
              sendJson(ws, {
                type: 'interim',
                text: interim.text,
                startMs: interim.startMs,
                endMs: interim.endMs,
              });
            }
          },
          onFinal: (text) => {
            const committed = assembler.onFinal(text);
            if (committed) {
              if (options.meetingStore) {
                void options.meetingStore.upsertLiveSegment(meetingId, committed.segment);
              }
              sendJson(ws, {
                type: 'final',
                segment: committed.segment,
                replacedSegmentId: committed.replacedSegmentId,
              });
            }
          },
          onTurnComplete: () => {
            assembler.onTurnComplete();
          },
          onError: (err) => {
            if (clientStopped) return;
            sendJson(ws, {
              type: 'error',
              code: 'GEMINI_LIVE_ERROR',
              message: err.message,
              recoverable: true,
            });
          },
          onClose: (info) => {
            upstream = null;
            if (!clientStopped && !isPaused) {
              upstreamClosedUnexpectedly = true;
              sendJson(ws, {
                type: 'status',
                state: 'degraded',
                detail: info.reason || 'Gemini Live connection closed',
              });
            }
          },
          },
          { language: meeting?.language }
        );

        if (clientStopped) {
          session.close();
          return;
        }

        upstream = session;
        upstreamConnecting = false;

        while (preconnectQueue.length > 0 && !isPaused && !clientStopped) {
          const chunk = preconnectQueue.shift()!;
          upstream.sendPcm(chunk);
        }

        sendJson(ws, { type: 'ready', meetingId });
        sendJson(ws, { type: 'status', state: 'connected' });
      } catch (err) {
        upstreamConnecting = false;
        upstream = null;
        if (!clientStopped) {
          sendJson(ws, {
            type: 'error',
            code: 'GEMINI_CONNECT_FAILED',
            message: err instanceof Error ? err.message : 'Failed to connect to Gemini Live',
            recoverable: false,
          });
          sendJson(ws, {
            type: 'status',
            state: 'degraded',
            detail: 'Live transcription unavailable',
          });
        }
      }
    };

    void openUpstream();

    ws.on('message', (raw: RawData, isBinary: boolean) => {
      if (clientStopped) return;

      if (isBinary) {
        if (isPaused) return;
        const decoded = decodePcmFrame(rawDataToUint8Array(raw));
        if (!decoded) return;

        assembler.onAudioClock(decoded.elapsedMs);

        if (upstream) {
          upstream.sendPcm(decoded.pcm);
        } else if (!upstreamClosedUnexpectedly) {
          if (preconnectQueue.length >= MAX_PRECONNECT_CHUNKS) {
            preconnectQueue.shift();
          }
          preconnectQueue.push(decoded.pcm);
        }
        return;
      }

      let control: ClientWsControlMessage | null = null;
      try {
        control = JSON.parse(raw.toString()) as ClientWsControlMessage;
      } catch {
        sendJson(ws, {
          type: 'error',
          code: 'INVALID_CONTROL_MESSAGE',
          message: 'Malformed control JSON frame',
          recoverable: true,
        });
        return;
      }

      if (control?.type === 'pause') {
        isPaused = true;
        preconnectQueue.length = 0;
        upstream?.endAudioStream();
      } else if (control?.type === 'resume') {
        isPaused = false;
        if (!upstream && !upstreamConnecting) {
          void openUpstream();
        }
      } else if (control?.type === 'stop') {
        clientStopped = true;
        preconnectQueue.length = 0;
        upstream?.endAudioStream();
        stopTimer = setTimeout(() => {
          upstream?.close();
          upstream = null;
          sendJson(ws, { type: 'status', state: 'stopped' });
          if (ws.readyState === WebSocket.OPEN) {
            ws.close(1000, 'Stopped');
          }
        }, stopDrainMs);
      }
    });

    const cleanup = () => {
      clientStopped = true;
      if (stopTimer) {
        clearTimeout(stopTimer);
        stopTimer = null;
      }
      preconnectQueue.length = 0;
      upstream?.close();
      upstream = null;
    };

    ws.on('close', cleanup);
    ws.on('error', cleanup);
  });

  return wss;
}
