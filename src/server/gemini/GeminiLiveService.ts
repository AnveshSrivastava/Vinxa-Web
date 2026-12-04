import { AudioTranscriptionConfigMode, GoogleGenAI, Modality, type Session } from '@google/genai';
import type { MeetingLanguage } from '../../shared/protocol.js';
import type { LiveTranscriptionMode } from '../config.js';

export interface LiveSessionCallbacks {
  onOpen?: () => void;
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onTurnComplete: () => void;
  onError: (err: Error) => void;
  onClose: (info: { code?: number; reason?: string }) => void;
}

export interface LiveTranscriptionSession {
  sendPcm(pcm: Uint8Array): void;
  endAudioStream(): void;
  close(): void;
}

export type LiveSessionFactory = (
  callbacks: LiveSessionCallbacks,
  sessionOptions?: { language?: MeetingLanguage }
) => Promise<LiveTranscriptionSession>;

export function createGeminiLiveSessionFactory(options: {
  apiKey: string;
  model: string;
  mode: LiveTranscriptionMode;
}): LiveSessionFactory {
  const ai = new GoogleGenAI({
    apiKey: options.apiKey,
    httpOptions: { apiVersion: 'v1beta' },
  });

  const sdkMode =
    options.mode === 'SMART'
      ? AudioTranscriptionConfigMode.SMART
      : AudioTranscriptionConfigMode.VERBATIM;

  return async (
    callbacks: LiveSessionCallbacks,
    sessionOptions?: { language?: MeetingLanguage }
  ): Promise<LiveTranscriptionSession> => {
    let closed = false;
    let sessionRef: Session | null = null;

    let resolveOpen!: () => void;
    let rejectOpen!: (err: Error) => void;
    const opened = new Promise<void>((res, rej) => {
      resolveOpen = res;
      rejectOpen = rej;
    });
    let didOpen = false;

    const languageCodes =
      sessionOptions?.language && sessionOptions.language !== 'auto'
        ? [sessionOptions.language]
        : [];

    const session = await ai.live.connect({
      model: options.model,
      config: {
        responseModalities: [Modality.TEXT],
        inputAudioTranscription: {
          mode: sdkMode,
          languageCodes,
        },
      },
      callbacks: {
        onopen: () => {
          didOpen = true;
          resolveOpen();
          callbacks.onOpen?.();
        },
        onmessage: (msg) => {
          const sc = msg.serverContent;
          if (!sc) return;

          if (sc.interimInputTranscription?.text) {
            callbacks.onInterim(sc.interimInputTranscription.text);
          }
          if (sc.inputTranscription?.text) {
            callbacks.onFinal(sc.inputTranscription.text);
          }
          if (sc.generationComplete || sc.turnComplete) {
            callbacks.onTurnComplete();
          }
        },
        onerror: (ev) => {
          const err = new Error(ev.message || 'Gemini Live WebSocket error');
          if (!didOpen) rejectOpen(err);
          callbacks.onError(err);
        },
        onclose: (ev) => {
          closed = true;
          if (!didOpen) {
            rejectOpen(new Error(ev.reason || `Gemini Live closed before open (code ${ev.code})`));
          }
          callbacks.onClose({ code: ev.code, reason: ev.reason });
        },
      },
    });

    sessionRef = session;
    await opened;

    return {
      sendPcm(pcm: Uint8Array) {
        if (closed || !sessionRef) return;
        const base64 = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString('base64');
        sessionRef.sendRealtimeInput({
          audio: {
            data: base64,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      },
      endAudioStream() {
        if (closed || !sessionRef) return;
        try {
          sessionRef.sendRealtimeInput({ audioStreamEnd: true });
        } catch {
          // Ignore if already closed
        }
      },
      close() {
        if (closed || !sessionRef) return;
        closed = true;
        try {
          sessionRef.close();
        } catch {
          // Ignore close errors
        }
      },
    };
  };
}
