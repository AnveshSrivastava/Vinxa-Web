import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import express, { type Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  BatchTranscriptionError,
  type BatchTranscriptionService,
} from '../gemini/GeminiBatchTranscriptionService.js';
import { toMeetingDto, type MeetingStore } from '../store/MeetingStore.js';
import { reconcileBatchTranscription } from '../transcription/TranscriptReconciler.js';

const CreateMeetingSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  source: z.enum(['microphone', 'tab']),
});

const PatchMeetingSchema = z.object({
  title: z.string().trim().min(1).max(160),
});

async function safeUnlink(filePath: string | null | undefined): Promise<void> {
  if (!filePath) return;
  await fsp.unlink(filePath).catch(() => {});
}

export function createMeetingsRouter(options: {
  store: MeetingStore;
  batchService: BatchTranscriptionService | null;
  tempAudioDir: string;
}): Router {
  fs.mkdirSync(options.tempAudioDir, { recursive: true });

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, options.tempAudioDir),
      filename: (req, file, cb) => {
        const safeId = String(req.params.id ?? 'meeting').replace(/[^A-Za-z0-9_-]/g, '');
        const ext = path.extname(file.originalname) || '.webm';
        cb(null, `${safeId}-${Date.now()}${ext}`);
      },
    }),
    limits: {
      fileSize: 200 * 1024 * 1024, // 200 MB cap
    },
  });

  const router = express.Router();

  router.post('/', async (req, res) => {
    const parsed = CreateMeetingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid meeting creation payload.' });
      return;
    }

    const record = await options.store.createMeeting({
      title: parsed.data.title ?? 'Untitled Meeting',
      source: parsed.data.source,
    });

    res.status(201).json(toMeetingDto(record));
  });

  router.get('/:id', async (req, res) => {
    const record = await options.store.getMeeting(req.params.id);
    if (!record) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    res.json(toMeetingDto(record));
  });

  router.patch('/:id', async (req, res) => {
    const parsed = PatchMeetingSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid meeting update payload.' });
      return;
    }
    const updated = await options.store.updateTitle(req.params.id, parsed.data.title);
    if (!updated) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    res.json(toMeetingDto(updated));
  });

  async function runEnrichment(meetingId: string, audioPath: string, mimeType: string) {
    if (!options.batchService) {
      const updated = await options.store.markEnrichmentFailed(meetingId, {
        errorMessage: 'Server GEMINI_API_KEY is not configured for batch transcription.',
        retainAudioPath: audioPath,
      });
      return {
        ok: false as const,
        status: 503,
        error: 'Batch transcription service unavailable.',
        meeting: updated ? toMeetingDto(updated) : null,
      };
    }

    try {
      const rawParts = await options.batchService.transcribeFile(audioPath, mimeType);
      const reconciled = reconcileBatchTranscription(meetingId, rawParts);

      if (reconciled.segments.length === 0) {
        // Delete temp audio only if audio had no detectable speech and wasn't a transient API failure;
        // retain if live fallback didn't exist? Keep behavior predictable: mark failed, delete empty/silent file if EMPTY_AUDIO.
        const updated = await options.store.markEnrichmentFailed(meetingId, {
          errorMessage: 'Batch transcription detected no audible speech in the recording.',
          retainAudioPath: audioPath,
        });
        return {
          ok: false as const,
          status: 422,
          error: 'No audible speech was detected in the recording.',
          meeting: updated ? toMeetingDto(updated) : null,
        };
      }

      // Delete temporary audio file once Stage 2 succeeds
      await safeUnlink(audioPath);
      const completed = await options.store.applyBatchEnrichment(meetingId, {
        speakers: reconciled.speakers,
        finalSegments: reconciled.segments,
        audioDeletedAt: Date.now(),
      });

      return {
        ok: true as const,
        status: 200,
        meeting: completed ? toMeetingDto(completed) : null,
      };
    } catch (err) {
      const message =
        err instanceof BatchTranscriptionError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Batch transcription failed.';

      const retainAudio =
        err instanceof BatchTranscriptionError && err.code === 'EMPTY_AUDIO' ? null : audioPath;
      if (!retainAudio) {
        await safeUnlink(audioPath);
      }

      const failed = await options.store.markEnrichmentFailed(meetingId, {
        errorMessage: message,
        retainAudioPath: retainAudio,
      });

      const httpCode =
        err instanceof BatchTranscriptionError && err.code === 'EMPTY_AUDIO' ? 400 : 502;

      return {
        ok: false as const,
        status: httpCode,
        error: message,
        meeting: failed ? toMeetingDto(failed) : null,
      };
    }
  }

  router.post('/:id/audio', upload.single('audio'), async (req, res) => {
    const file = req.file;
    const meeting = await options.store.getMeeting(String(req.params.id));
    if (!meeting) {
      await safeUnlink(file?.path);
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }

    if (!file) {
      res.status(400).json({ error: 'No audio file was uploaded.' });
      return;
    }

    if (file.size < 100) {
      await safeUnlink(file.path);
      res.status(400).json({ error: 'Uploaded audio file is empty or too short.' });
      return;
    }

    const durationMsRaw = Number(req.body?.durationMs);
    const endedAtRaw = Number(req.body?.endedAt);
    const mimeType = file.mimetype || 'audio/webm';

    await options.store.markProcessingStarted(meeting.id, {
      stage: 'batch_transcribing',
      audioPath: file.path,
      audioMimeType: mimeType,
      durationMs: Number.isFinite(durationMsRaw) ? durationMsRaw : undefined,
      endedAt: Number.isFinite(endedAtRaw) ? endedAtRaw : undefined,
    });

    const result = await runEnrichment(meeting.id, file.path, mimeType);
    if (result.ok) {
      res.status(200).json(result.meeting);
    } else {
      res.status(result.status).json({ error: result.error, meeting: result.meeting });
    }
  });

  router.post('/:id/retry', async (req, res) => {
    const meeting = await options.store.getMeeting(req.params.id);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }

    if (!meeting.audioPath) {
      res.status(400).json({ error: 'No retained audio file is available to retry.' });
      return;
    }

    const exists = await fsp
      .stat(meeting.audioPath)
      .then((s) => s.size >= 100)
      .catch(() => false);
    if (!exists) {
      res.status(400).json({ error: 'Retained audio file could not be found on disk.' });
      return;
    }

    await options.store.incrementRetry(meeting.id);
    await options.store.markProcessingStarted(meeting.id, {
      stage: 'batch_transcribing',
    });

    const result = await runEnrichment(
      meeting.id,
      meeting.audioPath,
      meeting.audioMimeType || 'audio/webm'
    );
    if (result.ok) {
      res.status(200).json(result.meeting);
    } else {
      res.status(result.status).json({ error: result.error, meeting: result.meeting });
    }
  });

  return router;
}
