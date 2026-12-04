# Vinxa Web

**Every meeting should produce something actionable.**

Vinxa Web is a zero-install, browser-based meeting intelligence application that captures microphone or browser-tab audio, streams real-time transcription, runs speaker-aware post-meeting batch transcription, extracts evidence-linked decisions and action items, and generates read-only shareable meeting reports.

---

## Core Pipeline

1. **Audio Capture Engine (`getUserMedia` / `getDisplayMedia` + `AudioWorklet` + `MediaRecorder`):** Captures Microphone or Browser Tab audio separately, validates audio track presence (rejects tab shares missing `"Share tab audio"`), emits 16kHz mono Int16 PCM chunks, and preserves complete recordings independently of live streaming.
2. **Stage 1 — Real-Time Transcription (`gemini-3.5-transcribe-live`, `v1beta`):** Streams PCM chunks over WebSocket through the backend relay, rendering ordered interim and committed segments with pause-aware timestamps. Recording survives cleanly if the WebSocket drops.
3. **Stage 2 — Post-Meeting Enrichment (`gemini-3.5-transcribe`, `v1alpha`):** Uploads the recorded audio on stop for speaker diarization (`Speaker 1`, `Speaker 2`, or `Unknown Speaker` when uncertain) and timestamps, automatically deleting temporary server audio after success (retained only on failure for retry).
4. **Stage 3 — Evidence-Linked Intelligence (`gemini-3.5-flash`):** Extracts summary, key points, confirmed decisions (strictly separated from proposals/rejections), action items (`null` when owner/deadline are absent), and unresolved issues—deterministically verifying every `evidenceSegmentIds` citation on the backend before setting `verified: true`.
5. **Persistence & Public Sharing (`node:sqlite` + `/s/:token`):** Persists meetings, speakers, segments, and insights in SQLite and generates 256-bit cryptographically random read-only share links (`/s/:token`) without exposing an unauthenticated global meeting list.

---

## Browser Compatibility

- **Desktop Chrome & Edge (Recommended):** Full support for both **Microphone** and **Browser Tab** (`getDisplayMedia` with `"Share tab audio"`).
- **Safari / Firefox:** Microphone capture works; browser tab audio sharing is limited or unsupported and will be caught by the missing-audio-track guard.

---

## Environment Variables

Copy `.env.example` to `.env` (never commit `.env`):

| Variable | Required | Default | Description |
|---|---|---|---|
| `GEMINI_API_KEY` | Yes | — | Google Gemini API key (server-side only) |
| `PORT` | No | `3001` | HTTP & WebSocket server port |
| `DATABASE_PATH` | No | `storage/vinxa.db` | SQLite database file path (mount to persistent disk in prod) |
| `TEMP_AUDIO_DIR` | No | `storage/temp` | Temporary upload folder (auto-cleaned after processing) |
| `GEMINI_LIVE_MODEL` | No | `gemini-3.5-transcribe-live` | Stage 1 live streaming model |
| `GEMINI_LIVE_MODE` | No | `VERBATIM` | `VERBATIM` or `SMART` |
| `GEMINI_BATCH_MODEL` | No | `gemini-3.5-transcribe` | Stage 2 batch diarization model (`v1alpha`) |
| `GEMINI_INTELLIGENCE_MODEL` | No | `gemini-3.5-flash` | Stage 3 structured JSON model |
| `GEMINI_INTELLIGENCE_THINKING` | No | `LOW` | `MINIMAL`, `LOW`, or `MEDIUM` |

---

## Local Development

```bash
npm install
cp .env.example .env
# Add your GEMINI_API_KEY in .env

# Starts Express/WS backend (:3001) + Vite dev server (:5173)
npm run dev
```

Open `http://localhost:5173` in Chrome or Edge.

---

## Single-Origin Production Build

```bash
npm run build
npm start
```

Express serves the built Vite SPA (`dist/`), `/worklets/pcm-processor.js`, REST endpoints (`/api/*`), and WebSocket relay (`/ws/transcribe/:meetingId`) from `http://localhost:3001`.

---

## Docker Deployment (Persistent Storage)

The included [Dockerfile](Dockerfile) configures `DATABASE_PATH=/data/vinxa.db` and `TEMP_AUDIO_DIR=/data/temp` with `VOLUME ["/data"]` so SQLite and pending retries survive container restarts:

```bash
docker build -t vinxa-web .
docker run -d --name vinxa-web \
  -p 3001:3001 \
  -v vinxa_data:/data \
  -e GEMINI_API_KEY="YOUR_KEY" \
  vinxa-web
```

> **Hosting Note:** Ensure your hosting provider mounts a persistent disk at `/data` (e.g., Railway Volume, Fly.io Volume, Render Persistent Disk, or a VPS Docker volume). Ephemeral filesystems without `/data` mounted will lose SQLite state on redeploy.

---

## Live Demo & Non-Mock Fallback Rehearsal

To pre-seed a genuine, non-mock two-speaker meeting into SQLite (processed through real `gemini-3.5-transcribe` and `gemini-3.5-flash`) before a presentation:

```bash
npm run build
npm run demo:seed
npm start
```

`demo:seed` outputs working `Owner URL` (`/meetings/:id`) and `Share URL` (`/s/:token`) links backed by real Gemini outputs and persisted in SQLite.

---

## Verification Commands

```bash
npm run typecheck
npm test
npm run build
```

## Documentation

- [Architecture & Data Contracts](docs/ARCHITECTURE.md)
- [Implementation Plan & Risk Register](docs/IMPLEMENTATION_PLAN.md)
- [Gemini Integration Validation Report](docs/GEMINI_VALIDATION_REPORT.md)
- [QA & Live Demo Guide](docs/QA_AND_DEMO.md)
- [Phase Status Tracker](docs/PHASE_STATUS.md)
