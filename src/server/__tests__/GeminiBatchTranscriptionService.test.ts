import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BatchTranscriptionError,
  createBatchTranscriptionService,
  normalizeAudioMimeType,
  type GeminiBatchClientLike,
} from '../gemini/GeminiBatchTranscriptionService.js';

describe('GeminiBatchTranscriptionService', () => {
  const tempFiles: string[] = [];

  async function makeTempAudio(bytes: number): Promise<string> {
    const filePath = path.join(os.tmpdir(), `vinxa-batch-test-${Date.now()}-${Math.random()}.webm`);
    await fs.writeFile(filePath, Buffer.alloc(bytes, 1));
    tempFiles.push(filePath);
    return filePath;
  }

  afterEach(async () => {
    for (const f of tempFiles.splice(0)) {
      await fs.unlink(f).catch(() => {});
    }
  });

  it('normalizes MediaRecorder codec MIME types cleanly', () => {
    expect(normalizeAudioMimeType('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(normalizeAudioMimeType('audio/mp4; codecs=mp4a.40.2')).toBe('audio/mp4');
    expect(normalizeAudioMimeType('')).toBe('audio/webm');
  });

  it('rejects empty or tiny audio files before uploading', async () => {
    const tiny = await makeTempAudio(10);
    const client: GeminiBatchClientLike = {
      uploadFile: vi.fn(),
      deleteFile: vi.fn(),
      transcribeUploadedFile: vi.fn(),
    };

    const svc = createBatchTranscriptionService({ client, retryDelaysMs: [1, 1] });
    await expect(svc.transcribeFile(tiny, 'audio/webm')).rejects.toMatchObject({
      code: 'EMPTY_AUDIO',
      retryable: false,
    });
    expect(client.uploadFile).not.toHaveBeenCalled();
  });

  it('retries transient 503 errors, succeeds, and deletes uploaded remote file', async () => {
    const audio = await makeTempAudio(2048);
    let attempts = 0;
    const client: GeminiBatchClientLike = {
      uploadFile: vi.fn(async () => ({ name: 'files/abc123', uri: 'https://example.com/abc123' })),
      deleteFile: vi.fn(async () => {}),
      transcribeUploadedFile: vi.fn(async () => {
        attempts++;
        if (attempts < 3) {
          throw Object.assign(new Error('Service unavailable'), { status: 503 });
        }
        return [{ speakerLabel: 'spk:0', text: 'Recovered after 503.' }];
      }),
    };

    const svc = createBatchTranscriptionService({ client, retryDelaysMs: [5, 5] });
    const parts = await svc.transcribeFile(audio, 'audio/webm;codecs=opus');

    expect(attempts).toBe(3);
    expect(parts).toHaveLength(1);
    expect(client.uploadFile).toHaveBeenCalledWith(audio, 'audio/webm');
    expect(client.deleteFile).toHaveBeenCalledWith('files/abc123');
  });

  it('fails fast without retries on 400 invalid argument and still deletes remote file', async () => {
    const audio = await makeTempAudio(2048);
    const client: GeminiBatchClientLike = {
      uploadFile: vi.fn(async () => ({ name: 'files/bad400', uri: 'https://example.com/bad400' })),
      deleteFile: vi.fn(async () => {}),
      transcribeUploadedFile: vi.fn(async () => {
        throw Object.assign(new Error('INVALID_ARGUMENT'), { status: 400 });
      }),
    };

    const svc = createBatchTranscriptionService({ client, retryDelaysMs: [5, 5] });
    await expect(svc.transcribeFile(audio, 'audio/webm')).rejects.toBeInstanceOf(BatchTranscriptionError);
    expect(client.transcribeUploadedFile).toHaveBeenCalledTimes(1);
    expect(client.deleteFile).toHaveBeenCalledWith('files/bad400');
  });
});
