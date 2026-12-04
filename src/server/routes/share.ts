import express, { type Router } from 'express';
import { toSharedMeetingDto, type MeetingStore } from '../store/MeetingStore.js';

const TOKEN_REGEX = /^[A-Za-z0-9_-]{16,128}$/;

export function createShareRouter(options: { store: MeetingStore }): Router {
  const router = express.Router();

  router.get('/:token', async (req, res) => {
    const token = String(req.params.token ?? '').trim();
    if (!TOKEN_REGEX.test(token)) {
      res.status(404).json({ error: 'Shared meeting report not found.' });
      return;
    }

    const meeting = await options.store.getByShareToken(token);
    if (!meeting) {
      res.status(404).json({ error: 'Shared meeting report not found.' });
      return;
    }

    res.status(200).json(toSharedMeetingDto(meeting));
  });

  // Explicitly block any write/mutation operations on the public share endpoint
  router.all('/:token', (_req, res) => {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Shared meeting reports are read-only.' });
  });

  return router;
}
