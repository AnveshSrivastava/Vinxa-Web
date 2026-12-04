# Vinxa Web — Implementation Plan & Risk Register

## 1. Prioritization Philosophy

Timeline priority is **working end-to-end technical pipeline before visual polish**:
1. Validate Gemini Live, Gemini Batch, and Structured Outputs first (Phase 1).
2. Prove browser audio capture and WebSocket streaming early (Phases 2–3).
3. Prove speaker-aware batch transcription and evidence-grounded intelligence (Phases 4–5).
4. Lock server-side persistence and cross-device public sharing (Phase 6).
5. Deliver a clean, polished, accessible SaaS UI and run full E2E QA + deployment (Phases 7–8).

---

## 2. Phase-by-Phase Roadmap & Acceptance Criteria

### Phase 0 — Product Discovery & Architecture Lock
- **Scope:** Inspect workspace, lock scope/simplifications, finalize data model, API/WS contracts, and lean docs. Zero application code.
- **Done When:** User approves `README.md`, `docs/ARCHITECTURE.md`, `docs/IMPLEMENTATION_PLAN.md`, and `docs/PHASE_STATUS.md`.

### Phase 1 — Environment & Gemini Integration Validation
- **Scope:** Initialize Node/TypeScript workspace skeleton, configure `.env` / `.env.example`, and execute real verification scripts against the Gemini API (`gemini-3.5-transcribe-live`, `gemini-3.5-transcribe`, and an accessible Gemini reasoning model for structured JSON).
- **Tests:** Valid key, invalid key, empty audio, short speech, 2-speaker audio diarization & timestamps, long pause, interrupted stream, quota/error handling, latency measurement.
- **Done When:** Real test outputs confirm both transcription paths + structured JSON generation work (or concrete constraints/workarounds are documented and approved).

### Phase 2 — Audio Capture Engine
- **Scope:** Frontend audio capture service supporting **Microphone** (`getUserMedia`) and **Browser Tab** (`getDisplayMedia`), `AudioWorklet` 16kHz PCM converter, `MediaRecorder` blob preservation, pause/resume/stop, pause-aware timer, missing-audio-track detection, permission-denial UX, and stream cleanup.
- **Tests:** Mic capture, tab audio capture, missing tab audio track rejection, permission denied, pause/resume timing, stop & MediaStream track cleanup, valid playable recorded blob.
- **Done When:** Both mic and tab modes detect missing audio reliably and produce complete, playable recordings.

### Phase 3 — Real-Time Transcription
- **Scope:** Backend `ws` live gateway + `GeminiLiveService`; stream 16kHz PCM from browser to Gemini Live; handle interim/final transcription events, deduplication, ordered `S`-prefixed live segments, elapsed timestamps, basic WS reconnect/error handling, and keeping `MediaRecorder` running if transcription fails.
- **Tests:** Live speech (mic & tab), interim updates, final segment commit, zero duplicate segments, monotonic ordering, simulated WS disconnect, recording survival on API failure.
- **Done When:** Live speech renders in the browser during active recording without blocking capture.

### Phase 4 — Final Transcription Enrichment
- **Scope:** Audio upload endpoint (`POST /api/meetings/:id/audio`), temporary server audio storage, `GeminiBatchService` using `gemini-3.5-transcribe`, speaker mapping (`Speaker 1`, `Speaker 2`, `Unknown Speaker`), `speakerAttributionUncertain` handling, batch failure/retry without losing Stage 1 live fallback, and automatic temp audio deletion after successful processing.
- **Tests:** 2-speaker audio, multi-turn speaker switches, long pauses, short utterances, uncertain speaker labeling, Stage 2 API failure retaining live transcript & audio for retry, temp audio deletion after success.
- **Done When:** Finalized speaker-attributed transcript replaces live view on success and falls back cleanly on failure.

### Phase 5 — Meeting Intelligence
- **Scope:** `IntelligenceService` generating summary, key points, confirmed decisions, action items, and unresolved issues via Zod-validated Gemini structured outputs + deterministic backend `evidenceSegmentIds` verifier (`verified: false` when invalid/missing).
- **Tests:** Conversations with confirmed decision, unapproved proposal, rejected proposal, unresolved topic, explicit vs. missing owner (`null`), explicit vs. missing deadline (`null`), contradictory statements, and fabricated segment ID defense.
- **Done When:** Schema validation + deterministic evidence checks pass across all adversarial conversation cases.

### Phase 6 — Persistence & Sharing
- **Scope:** SQLite schema (4 tables: `meetings`, `speakers`, `transcript_segments`, `insights`), persistent storage wiring, cryptographically random `shareToken`, read-only `GET /api/share/:token`, `404` on invalid token, no global meeting listing endpoint, and persistence across server restarts.
- **Tests:** Create/save/retrieve meeting, restart server and reload, open `/api/share/:token` from separate client, invalid token `404`, read-only enforcement.
- **Done When:** Full meeting state survives restarts and shared read-only reports load reliably across browsers/devices.

### Phase 7 — Frontend Product Experience & Integration
- **Scope:** Complete, cohesive SaaS UI: Landing, New Meeting & Source Selector, Permission/Error states, Live Recording Dashboard, Processing Status screen, Meeting Report (Summary, Key Points, Decisions, Action Items, Speaker Transcript), click-to-evidence transcript highlighting, Share URL generator with public-access disclosure, and Public Read-Only Report view.
- **Tests:** End-to-end UI flow, button/control states, loading/error states, evidence jump-to-segment, share link copy & incognito read-only check, TypeScript & production build checks.
- **Done When:** Entire user journey works end-to-end against real backend + Gemini APIs with zero mock data.

### Phase 8 — End-to-End QA & Deployment
- **Scope:** Choose and deploy to simplest persistent-storage host (based on Phase 1–6 footprint), verify Chrome & Edge flows, test permission/network/API failures, audit secrets & console logs, prepare fallback demo recording, and verify fresh-session E2E demo.
- **Done When:** Publicly accessible deployment passes the complete 8-step live demonstration checklist cleanly.

---

## 3. Risk Register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| `gemini-3.5-transcribe-live` or `gemini-3.5-transcribe` payload/quota surprises | Medium | High | Validate directly in Phase 1 with real audio before building capture/UI. |
| Browser tab sharing returns video without audio track | High | High | Inspect `stream.getAudioTracks().length`; block start and prompt user to re-share with tab audio checked. |
| Tab audio unsupported in Safari / limited in Firefox | High | Medium | Detect capability & clearly guide users toward Chrome/Edge for tab capture; keep mic mode working broadly. |
| Live WebSocket drop interrupts UX during a meeting | Medium | Medium | Basic reconnect + keep `MediaRecorder` completely decoupled so audio capture & Stage 2 never fail due to Stage 1 drops. |
| Batch speaker diarization mislabels short/overlapping turns | Medium | Medium | Use generic labels (`Speaker 1`, `Speaker 2`) and flag uncertain segments honestly rather than inventing certainty. |
| LLM extracts proposals as decisions or invents owners/evidence IDs | Medium | High | Strict prompt + nullable Zod schema + deterministic backend verification of every `evidenceSegmentIds` entry. |
| Hosting target wipes SQLite / temp audio on restart | Medium | High | Defer host lock until after Phase 1, then require persistent disk/volume before Phase 8 sign-off. |
