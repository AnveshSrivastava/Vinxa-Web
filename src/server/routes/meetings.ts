import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import express, { type Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  SUPPORTED_LANGUAGES,
  type MeetingActionItem,
  type MeetingLanguage,
} from '../../shared/protocol.js';
import {
  BatchTranscriptionError,
  type BatchTranscriptionService,
} from '../gemini/GeminiBatchTranscriptionService.js';
import {
  CrossMeetingQaError,
  type CrossMeetingQaService,
} from '../gemini/GeminiCrossMeetingQaService.js';
import type { IntelligenceService } from '../gemini/GeminiIntelligenceService.js';
import {
  WebhookDeliveryError,
  WebhookValidationError,
  dispatchWebhookExport,
} from '../services/WebhookExporter.js';
import { toMeetingDto, type MeetingRecordInternal, type MeetingStore } from '../store/MeetingStore.js';
import { reconcileBatchTranscription } from '../transcription/TranscriptReconciler.js';

const CreateMeetingSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  source: z.enum(['microphone', 'tab', 'combined']),
  language: z.enum(SUPPORTED_LANGUAGES).optional(),
});

const PatchMeetingSchema = z.object({
  title: z.string().trim().min(1).max(160),
});

const PatchSpeakerSchema = z.object({
  displayName: z.string().trim().max(60),
});

const PatchActionItemSchema = z
  .object({
    status: z.enum(['pending', 'completed']).optional(),
    assignee: z.string().trim().max(120).nullable().optional(),
    confirmDone: z.boolean().optional(),
  })
  .refine(
    (d) => d.status !== undefined || d.assignee !== undefined || d.confirmDone !== undefined,
    { message: 'At least one action item field must be provided.' }
  );

const MergeTaskPackSchema = z.object({
  actionItems: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(120),
        task: z.string().trim().min(1).max(500),
        assignee: z.string().trim().max(120).nullable().optional().default(null),
        deadline: z.string().trim().max(120).nullable().optional().default(null),
        evidenceSegmentIds: z.array(z.string()).optional().default([]),
        status: z.enum(['pending', 'completed']).optional().default('pending'),
        confirmedAt: z.number().nullable().optional().default(null),
        verified: z.boolean().optional().default(false),
      })
    )
    .min(1)
    .max(200),
});

const ExportWebhookSchema = z.object({
  webhookUrl: z.string().trim().min(1).max(2000),
  format: z.enum(['generic', 'jira', 'ado']).optional().default('generic'),
});

const CreateBookmarkSchema = z.object({
  timestampMs: z.number().finite().min(0),
  label: z.string().trim().max(120).optional(),
});

const CrossMeetingAskSchema = z.object({
  question: z.string().trim().min(2).max(500),
  meetingIds: z.array(z.string().trim().min(1).max(120)).min(1).max(20),
});

async function safeUnlink(filePath: string | null | undefined): Promise<void> {
  if (!filePath) return;
  await fsp.unlink(filePath).catch(() => {});
}

export function createMeetingsRouter(options: {
  store: MeetingStore;
  batchService: BatchTranscriptionService | null;
  intelligenceService: IntelligenceService | null;
  crossMeetingQaService?: CrossMeetingQaService | null;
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
      language: parsed.data.language ?? 'auto',
    });

    res.status(201).json(toMeetingDto(record));
  });

  router.post('/ask', async (req, res) => {
    const parsed = CrossMeetingAskSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Provide a question (2-500 chars) and 1-20 saved meeting IDs.',
      });
      return;
    }

    if (!options.crossMeetingQaService) {
      res.status(503).json({
        error: 'Cross-meeting Q&A service is not configured.',
      });
      return;
    }

    const uniqueIds = Array.from(new Set(parsed.data.meetingIds));
    const records = await Promise.all(uniqueIds.map((id) => options.store.getMeeting(id)));
    const loadedMeetings = records.filter((r): r is MeetingRecordInternal => Boolean(r));

    if (loadedMeetings.length === 0) {
      res.status(400).json({
        error: 'None of the selected meetings were found in storage.',
      });
      return;
    }

    try {
      const answer = await options.crossMeetingQaService.answerQuestion(
        parsed.data.question,
        loadedMeetings
      );
      res.status(200).json(answer);
    } catch (err) {
      if (err instanceof CrossMeetingQaError) {
        const status = err.code === 'NO_MEETINGS' ? 400 : 502;
        res.status(status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Cross-meeting Q&A failed unexpectedly.' });
    }
  });

  router.post('/:id/bookmarks', async (req, res) => {
    const parsed = CreateBookmarkSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid bookmark payload.' });
      return;
    }

    const bookmark = await options.store.addBookmark(req.params.id, {
      timestampMs: parsed.data.timestampMs,
      label: parsed.data.label ?? '',
    });
    if (!bookmark) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }

    res.status(201).json(bookmark);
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

  router.patch('/:id/action-items/:itemId', async (req, res) => {
    const parsed = PatchActionItemSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid action item update payload.' });
      return;
    }

    const result = await options.store.updateActionItem(
      req.params.id,
      req.params.itemId,
      parsed.data
    );

    if (!result.ok) {
      res.status(404).json({
        error:
          result.reason === 'MEETING_NOT_FOUND'
            ? 'Meeting not found.'
            : 'Action item not found.',
      });
      return;
    }

    res.status(200).json(toMeetingDto(result.meeting));
  });

  router.patch('/:id/speakers/:speakerId', async (req, res) => {
    const parsed = PatchSpeakerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Display name must be a string up to 60 characters.' });
      return;
    }

    const result = await options.store.updateSpeakerName(
      req.params.id,
      req.params.speakerId,
      parsed.data.displayName
    );

    if (!result.ok) {
      res.status(404).json({
        error:
          result.reason === 'MEETING_NOT_FOUND'
            ? 'Meeting not found.'
            : 'Speaker not found.',
      });
      return;
    }

    res.status(200).json(toMeetingDto(result.meeting));
  });

  router.post('/:id/merge-tasks', async (req, res) => {
    const parsed = MergeTaskPackSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid task pack payload.' });
      return;
    }

    const items: MeetingActionItem[] = parsed.data.actionItems.map((a) => ({
      id: a.id,
      task: a.task,
      assignee: a.assignee ?? null,
      deadline: a.deadline ?? null,
      evidenceSegmentIds: a.evidenceSegmentIds,
      status: a.status,
      confirmedAt: a.confirmedAt ?? null,
      verified: a.verified,
    }));

    const result = await options.store.mergeTaskPack(req.params.id, items);
    if (!result.ok) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }

    res.status(200).json({
      mergedCount: result.mergedCount,
      skippedCount: result.skippedCount,
      meeting: toMeetingDto(result.meeting),
    });
  });

  router.post('/:id/export-webhook', async (req, res) => {
    const parsed = ExportWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid webhook export payload.' });
      return;
    }

    const meeting = await options.store.getMeeting(req.params.id);
    if (!meeting) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }

    try {
      const exportResult = await dispatchWebhookExport(
        meeting,
        parsed.data.webhookUrl,
        parsed.data.format
      );
      res.status(200).json(exportResult);
    } catch (err) {
      if (err instanceof WebhookValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err instanceof WebhookDeliveryError) {
        res.status(502).json({ error: err.message });
        return;
      }
      res.status(502).json({ error: 'Webhook export failed.' });
    }
  });

  async function runIntelligence(meetingId: string) {
    const meeting = await options.store.getMeeting(meetingId);
    if (!meeting) {
      return { ok: false as const, status: 404, error: 'Meeting not found.', meeting: null };
    }

    const activeSegments =
      meeting.finalSegments.length > 0 ? meeting.finalSegments : meeting.liveSegments;
    if (activeSegments.length === 0) {
      return {
        ok: false as const,
        status: 400,
        error: 'No transcript segments available to analyze.',
        meeting: toMeetingDto(meeting),
      };
    }

    if (!options.intelligenceService) {
      const updated = await options.store.markIntelligenceFailed(
        meetingId,
        'Meeting intelligence service is not configured.'
      );
      return {
        ok: false as const,
        status: 503,
        error: 'Meeting intelligence service unavailable.',
        meeting: updated ? toMeetingDto(updated) : null,
      };
    }

    await options.store.markProcessingStarted(meetingId, { stage: 'generating_insights' });

    try {
      const notes = await options.intelligenceService.generateNotes(activeSegments, {
        language: meeting.language,
      });
      const saved = await options.store.saveInsights(meetingId, notes);
      return {
        ok: true as const,
        status: 200,
        meeting: saved ? toMeetingDto(saved) : null,
      };
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to generate meeting intelligence.';
      const partial = await options.store.markIntelligenceFailed(meetingId, message);
      return {
        ok: false as const,
        status: 502,
        error: message,
        meeting: partial ? toMeetingDto(partial) : null,
      };
    }
  }

  async function runEnrichment(
    meetingId: string,
    audioPath: string,
    mimeType: string,
    language: MeetingLanguage
  ) {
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
      const rawParts = await options.batchService.transcribeFile(audioPath, mimeType, {
        language,
      });
      const reconciled = reconcileBatchTranscription(meetingId, rawParts);

      if (reconciled.segments.length === 0) {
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
      const enriched = await options.store.applyBatchEnrichment(meetingId, {
        speakers: reconciled.speakers,
        finalSegments: reconciled.segments,
        audioDeletedAt: Date.now(),
      });

      // Automatically trigger Stage 3 intelligence when configured
      if (options.intelligenceService) {
        return await runIntelligence(meetingId);
      }

      return {
        ok: true as const,
        status: 200,
        meeting: enriched ? toMeetingDto(enriched) : null,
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

    const result = await runEnrichment(meeting.id, file.path, mimeType, meeting.language);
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
      meeting.audioMimeType || 'audio/webm',
      meeting.language
    );
    if (result.ok) {
      res.status(200).json(result.meeting);
    } else {
      res.status(result.status).json({ error: result.error, meeting: result.meeting });
    }
  });

  router.post('/:id/analyze', async (req, res) => {
    const result = await runIntelligence(req.params.id);
    if (result.ok) {
      res.status(200).json(result.meeting);
    } else {
      res.status(result.status).json({ error: result.error, meeting: result.meeting });
    }
  });

  router.post('/:id/share', async (req, res) => {
    const shareToken = await options.store.generateShareToken(req.params.id);
    if (!shareToken) {
      res.status(404).json({ error: 'Meeting not found.' });
      return;
    }
    res.status(200).json({
      shareToken,
      sharePath: `/s/${shareToken}`,
    });
  });

  return router;
}
