import fs from 'node:fs/promises';
import { AudioTranscriptionConfigMode, GoogleGenAI } from '@google/genai';
import type { MeetingLanguage } from '../../shared/protocol.js';
import type { BatchTranscriptionPart } from '../transcription/TranscriptReconciler.js';

export class BatchTranscriptionError extends Error {
  readonly code: 'EMPTY_AUDIO' | 'INVALID_INPUT' | 'TRANSIENT_FAILURE' | 'AUTH_ERROR' | 'NO_TRANSCRIPT';
  readonly retryable: boolean;

  constructor(
    code: BatchTranscriptionError['code'],
    message: string,
    options?: { retryable?: boolean; cause?: unknown }
  ) {
    super(message, { cause: options?.cause });
    this.name = 'BatchTranscriptionError';
    this.code = code;
    this.retryable = options?.retryable ?? false;
  }
}

export interface BatchTranscriptionOptions {
  language?: MeetingLanguage;
}

export interface BatchTranscriptionService {
  transcribeFile(
    filePath: string,
    mimeType: string,
    options?: BatchTranscriptionOptions
  ): Promise<BatchTranscriptionPart[]>;
}

export interface GeminiBatchClientLike {
  uploadFile(filePath: string, mimeType: string): Promise<{ name?: string; uri: string }>;
  deleteFile(name: string): Promise<void>;
  transcribeUploadedFile(
    fileUri: string,
    mimeType: string,
    options?: BatchTranscriptionOptions
  ): Promise<BatchTranscriptionPart[]>;
}

const DEFAULT_RETRY_DELAYS_MS = [1000, 2500];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function normalizeAudioMimeType(rawMime: string): string {
  const base = rawMime.split(';')[0]?.trim().toLowerCase();
  if (!base || base === 'application/octet-stream') {
    return 'audio/webm';
  }
  return base;
}

function getHttpStatus(err: unknown): number | null {
  if (err && typeof err === 'object' && 'status' in err && typeof err.status === 'number') {
    return err.status;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('"code":503') || msg.includes('UNAVAILABLE')) return 503;
  if (msg.includes('"code":429') || msg.includes('RESOURCE_EXHAUSTED')) return 429;
  if (msg.includes('"code":400') || msg.includes('INVALID_ARGUMENT')) return 400;
  if (msg.includes('"code":401') || msg.includes('"code":403')) return 401;
  return null;
}

function isTransientError(err: unknown): boolean {
  const status = getHttpStatus(err);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('fetch failed') ||
    msg.includes('network')
  );
}

export function createGeminiBatchClient(options: {
  apiKey: string;
  model: string;
}): GeminiBatchClientLike {
  const uploadClient = new GoogleGenAI({ apiKey: options.apiKey });
  const batchClient = new GoogleGenAI({
    apiKey: options.apiKey,
    httpOptions: { apiVersion: 'v1alpha' },
  });

  return {
    async uploadFile(filePath: string, mimeType: string) {
      const uploaded = await uploadClient.files.upload({
        file: filePath,
        config: { mimeType },
      });
      if (!uploaded.uri) {
        throw new Error('Gemini Files API did not return a file URI.');
      }
      return { name: uploaded.name, uri: uploaded.uri };
    },
    async deleteFile(name: string) {
      await uploadClient.files.delete({ name }).catch(() => {});
    },
    async transcribeUploadedFile(
      fileUri: string,
      mimeType: string,
      transcribeOptions?: BatchTranscriptionOptions
    ) {
      const languageCodes =
        transcribeOptions?.language && transcribeOptions.language !== 'auto'
          ? [transcribeOptions.language]
          : [];

      const response = await batchClient.models.generateContent({
        model: options.model,
        contents: [{ fileData: { fileUri, mimeType } }],
        config: {
          audioTranscriptionConfig: {
            mode: AudioTranscriptionConfigMode.VERBATIM,
            diarization: true,
            wordTimestamp: true,
            languageCodes,
          },
        },
      });

      const parts = response.candidates?.[0]?.content?.parts ?? [];
      const structuredParts: BatchTranscriptionPart[] = [];

      for (const part of parts) {
        const at = (part as { audioTranscription?: BatchTranscriptionPart }).audioTranscription;
        if (at && at.text) {
          structuredParts.push(at);
        }
      }

      if (structuredParts.length > 0) {
        return structuredParts;
      }

      const fallbackText = response.text?.trim();
      if (fallbackText) {
        return [{ text: fallbackText, uncertain: true }];
      }

      return [];
    },
  };
}

export function createBatchTranscriptionService(options: {
  client: GeminiBatchClientLike;
  retryDelaysMs?: number[];
}): BatchTranscriptionService {
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;

  return {
    async transcribeFile(
      filePath: string,
      rawMimeType: string,
      transcribeOptions?: BatchTranscriptionOptions
    ): Promise<BatchTranscriptionPart[]> {
      const stat = await fs.stat(filePath).catch(() => null);
      if (!stat || stat.size < 100) {
        throw new BatchTranscriptionError(
          'EMPTY_AUDIO',
          'Recorded audio is empty or too short to transcribe.',
          { retryable: false }
        );
      }

      const mimeType = normalizeAudioMimeType(rawMimeType);
      const uploaded = await options.client.uploadFile(filePath, mimeType);

      try {
        let lastErr: unknown;
        for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
          try {
            return await options.client.transcribeUploadedFile(
              uploaded.uri,
              mimeType,
              transcribeOptions
            );
          } catch (err) {
            lastErr = err;
            const status = getHttpStatus(err);
            if (status === 401 || status === 403) {
              throw new BatchTranscriptionError(
                'AUTH_ERROR',
                'Gemini API authentication failed during batch transcription.',
                { retryable: false, cause: err }
              );
            }
            if (status === 400 || status === 404) {
              throw new BatchTranscriptionError(
                'INVALID_INPUT',
                err instanceof Error ? err.message : 'Invalid batch transcription request.',
                { retryable: false, cause: err }
              );
            }
            if (!isTransientError(err) || attempt === retryDelays.length) {
              throw new BatchTranscriptionError(
                'TRANSIENT_FAILURE',
                err instanceof Error ? err.message : 'Batch transcription failed.',
                { retryable: true, cause: err }
              );
            }
            await sleep(retryDelays[attempt]);
          }
        }
        throw lastErr;
      } finally {
        if (uploaded.name) {
          await options.client.deleteFile(uploaded.name);
        }
      }
    },
  };
}
