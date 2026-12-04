# Vinxa Web

Browser-based meeting intelligence application that captures meeting audio, transcribes speech in real time, enriches finalized transcripts with speaker labels, extracts evidence-linked decisions and action items, and generates shareable read-only meeting notes.

## Core User Journey

1. Open Vinxa Web in a desktop browser (Chrome / Edge recommended).
2. Start a new meeting and choose an audio source (**Microphone** or **Browser Tab**).
3. Record with pause, resume, and stop controls while watching live timestamped transcription.
4. Process the recording to generate a speaker-labeled transcript (`Speaker 1`, `Speaker 2`, ...), summary, key discussion points, confirmed decisions, action items, and unresolved issues.
5. Inspect evidence links connecting each decision and action item back to specific transcript segments.
6. Generate and share a public read-only URL accessible across devices and browsers.

## Architecture Summary

- **Frontend:** React, TypeScript, Vite, Tailwind CSS, Lucide Icons
- **Backend:** Node.js, Express, `ws` WebSocket gateway, TypeScript (modular monolith)
- **AI (Server-Side Only):**
  - Stage 1 (Live): `gemini-3.5-transcribe-live` via Gemini Live API
  - Stage 2 (Batch): `gemini-3.5-transcribe` via Gemini Files / Generate API
  - Stage 3 (Intelligence): Best accessible Gemini structured-output model (validated in Phase 1)
- **Persistence:** SQLite (`meetings`, `speakers`, `transcript_segments`, `insights`) + temporary audio storage deleted automatically after successful processing

## Documentation

- [Architecture & Data Contracts](docs/ARCHITECTURE.md)
- [Implementation Plan & Risk Register](docs/IMPLEMENTATION_PLAN.md)
- [Phase Status Tracker](docs/PHASE_STATUS.md)

## Status

Currently at **Phase 0 (Product Discovery & Architecture Lock)**. Application setup and Gemini integration validation begin in Phase 1 upon approval.
