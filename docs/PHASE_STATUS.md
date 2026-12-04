# Vinxa Web — Phase Status

| Phase | Name | Status | Notes |
|---|---|---|---|
| **0** | Product Discovery & Architecture Lock | **APPROVED** | Lean docs & architecture locked and committed. |
| **1** | Environment & Gemini Integration Validation | **APPROVED** | Live (`v1beta`), Batch (`v1alpha`), Structured JSON (`gemini-3.5-flash`), and error tests passed and committed. |
| **2** | Audio Capture Engine | **APPROVED** | Mic/Tab `AudioCaptureEngine`, `AudioWorklet` 16kHz PCM pipeline, `MediaRecorder` preservation, 9 unit tests + Chrome headless smoke test passed and committed. |
| **3** | Real-Time Transcription | **APPROVED** | Express/`ws` relay, `GeminiLiveService` (`v1beta`), `LiveTranscriptAssembler`, `LiveTranscriptionClient`, 16/16 unit tests, real WS relay integration, and Chrome WS-drop survival verified and committed. |
| **4** | Final Transcription Enrichment | **APPROVED** | `GeminiBatchTranscriptionService` (`v1alpha`), `TranscriptReconciler`, `MeetingStore`, upload/retry routes, 25/25 unit/route tests, real `.wav` & Chrome `audio/webm;codecs=opus` batch checks passed and committed. |
| **5** | Meeting Intelligence | **APPROVED** | `GeminiIntelligenceService` (`gemini-3.5-flash`, `LOW` thinking: `6.76s`), `EvidenceValidator`, `/analyze` endpoint, 31/31 unit/route tests, 9-case adversarial check, and Chrome WebM Stage 2+3 E2E passed and committed. |
| **6** | Persistence & Sharing | **APPROVED** | 4-table `node:sqlite` DB (`SqliteMeetingStore`), cryptographic `shareToken`, read-only `/api/share/:token` + `/s/:token`, `GET /api/meetings` disabled, 33/33 tests + real server-restart incognito Chrome check passed and committed. |
| **7** | Frontend Product Experience & Integration | **APPROVED** | Dark SaaS UI (Landing, Recording, Processing, Report w/ click-to-highlight evidence, title edit, action toggles, `/s/:token`), SPA `dist/` serving, 35/35 tests, and single-origin Chrome E2E passed and committed. |
| **8** | End-to-End QA & Deployment | **APPROVED** | `Dockerfile`, `.dockerignore`, updated `README.md`, `demo:seed` fallback, `docs/QA_AND_DEMO.md`, secret audit, 35/35 tests, and fresh-profile Chrome QA drills passed and committed. |
| **9** | Live Moment Bookmarks & Multi-Language Capture | **APPROVED** | Live bookmarks (`bookmarks_json`), 7-language setup + Stage 1/2/3 propagation, safe `PRAGMA table_info` SQLite migrations, 43/43 tests, and Chrome `/`, `/meetings/:id`, & incognito `/s/:token` E2E passed and committed. |
| **10** | Task Workflows, Commitments & Jira/ADO Webhook Export | **APPROVED** | Decision categories, By Owner / Copy Task Pack / Merge Task Pack, inline assign & Confirm Done, SSRF-safe Jira/ADO/Generic webhook export verified and committed. |
| **11** | Scoped Cross-Meeting Q&A | **APPROVED** | Browser `localStorage`-scoped `POST /api/meetings/ask` with verified `[Meeting Title · S4]` deep-link jump highlighting verified and committed. |
| **12** | Optional Speaker Labeling | **APPROVED** | Post-transcription `speakers.display_name` mapping in SQLite (`PRAGMA table_info` migration), `PATCH /api/meetings/:id/speakers/:speakerId`, inline rename/reset UI, action item quick-picks, and read-only `/s/:token` projection verified and committed. |

## Locked Architectural Decisions (Phase 0)

- **Audio Modes:** Microphone and Browser Tab as separate modes; Combined Mic + Tab deferred.
- **Database:** 4 SQLite tables (`meetings`, `speakers`, `transcript_segments`, `insights`); processing status stored on `meetings`.
- **Transcription Strategy:** Stage 2 (`gemini-3.5-transcribe`) is the authoritative final transcript; Stage 1 (`gemini-3.5-transcribe-live`) preserved as fallback. No custom reconciliation engine unless Phase 1/4 testing demonstrates necessity.
- **Speaker Labels:** Honest generic labels (`Speaker 1`, `Speaker 2`, `Unknown Speaker`).
- **Audio Retention:** Preserve audio temporarily during recording/processing; delete automatically after successful processing (retain only on failure for retry).
- **Access & Sharing:** No user auth and no global meeting listing; unique read-only `shareToken` for cross-device public access.
- **Intelligence Model:** Determined empirically in Phase 1 based on API key access.
- **Hosting:** Decide simplest persistent-storage deployment option after Phase 1 validation.
