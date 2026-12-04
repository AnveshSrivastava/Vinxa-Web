# Vinxa Web — Architecture, Data Model & API Contract

## 1. Product Scope & Boundaries

### Included in MVP
- Browser audio capture with separate **Microphone** (`getUserMedia`) and **Browser Tab** (`getDisplayMedia`) modes.
- Audio track verification (explicitly blocks/warns if tab sharing has no audio track).
- Start, pause, resume, and stop controls with pause-aware elapsed timer.
- Stage 1 live transcription via backend WebSocket proxy to `gemini-3.5-transcribe-live`.
- Stage 2 batch transcription via `gemini-3.5-transcribe` as the authoritative finalized transcript (with Stage 1 live transcript preserved as fallback).
- Honest generic speaker labels (`Speaker 1`, `Speaker 2`, `Unknown Speaker`) without fabricated real names.
- Evidence-linked meeting intelligence (summary, key points, decisions, action items, unresolved issues) with backend deterministic verification of `evidenceSegmentIds`.
- Temporary audio retention during processing, followed by automatic deletion once batch transcription succeeds (retained only on failure for retry).
- Cryptographically random `shareToken` for cross-device, read-only public notes (`/s/:token`).

### Explicitly Deferred / Excluded
- Combined Mic + Tab recording mode (deferred to avoid echo/bleed and dual-attribution complexity).
- User authentication / accounts and global "Recent Meetings" dashboard (no public meeting enumeration).
- Complex custom live-to-batch reconciliation engine (unless Phase 1/4 testing demonstrates a real need).
- Preemptive WebSocket session rotation (start with basic reconnection & error handling).
- Video conferencing, calendar sync, project-management integrations, chatbot Q&A, collaborative editing.

---

## 2. System Architecture (Modular Monolith)

```
Browser (React + TS + Vite)
 ├── Audio Capture (getUserMedia / getDisplayMedia)
 │    ├── AudioWorklet / PCM 16kHz mono stream ──────────► WS /ws/transcribe/:meetingId
 │    └── MediaRecorder (WebM/Opus blob) ─────────────────► POST /api/meetings/:id/audio
 └── Views: Landing / New Meeting / Live / Processing / Report / Public Share (/s/:token)
          │
          ▼
Backend (Node.js + Express + ws + TypeScript)
 ├── REST API & Validation (Zod)
 ├── WS Live Gateway ──────► GeminiLiveService (gemini-3.5-transcribe-live)
 ├── Processing Pipeline
 │    ├── GeminiBatchService (gemini-3.5-transcribe) -> Authoritative transcript + speakers
 │    ├── Audio Cleanup (deletes temp audio on success; keeps on failure for retry)
 │    └── IntelligenceService (Gemini Structured JSON + deterministic evidence check)
 └── Persistence (SQLite + Temp Disk Storage)
```

### Security & Public Access Model
- `GEMINI_API_KEY` stays strictly on the server via environment variables.
- No global meeting listing endpoint (`GET /api/meetings` is not exposed).
- **Meeting URL vs. Share URL distinction:**
  - `/meetings/:id` (`GET /api/meetings/:id`, `PATCH /api/meetings/:id`, `POST /api/meetings/:id/*`) is the **meeting owner's workspace/report**, NOT a public sharing endpoint.
  - **Known MVP Limitation:** Without user authentication, the unguessable UUID `id` effectively acts as a bearer/secret access identifier for the owner view. This is acceptable for a hackathon MVP/demo, not multi-tenant production security.
  - `/s/:token` (`GET /api/share/:token`) is the **explicitly shared, strictly read-only public report**, using a separate 32-byte cryptographically random `shareToken` and returning a sanitized projection with a clear public-access disclosure.

---

## 3. Simplified Data Model (4 SQLite Tables)

### 3.1 `meetings`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID v4 |
| `title` | TEXT NOT NULL | Meeting title |
| `source` | TEXT NOT NULL | `'microphone' \| 'tab'` |
| `status` | TEXT NOT NULL | `'recording' \| 'processing' \| 'completed' \| 'partial' \| 'failed'` |
| `processing_stage` | TEXT NULL | `'uploading' \| 'batch_transcribing' \| 'generating_insights' \| 'done'` |
| `processing_error` | TEXT NULL | Safe human-readable error message if failed/partial |
| `retry_count` | INTEGER NOT NULL DEFAULT 0 | Retry attempts counter |
| `started_at` | INTEGER NOT NULL | Epoch ms |
| `ended_at` | INTEGER NULL | Epoch ms |
| `duration_ms` | INTEGER NOT NULL DEFAULT 0 | Active recorded duration excluding pauses |
| `audio_path` | TEXT NULL | Temporary server file path while pending/failed; cleared after deletion |
| `audio_mime_type` | TEXT NULL | e.g., `audio/webm` |
| `audio_deleted_at` | INTEGER NULL | Epoch ms when temporary audio was deleted |
| `share_token` | TEXT UNIQUE NULL | 256-bit random URL-safe token |
| `created_at` | INTEGER NOT NULL | Epoch ms |
| `updated_at` | INTEGER NOT NULL | Epoch ms |

### 3.2 `speakers`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | UUID or `{meetingId}_spk_{n}` |
| `meeting_id` | TEXT NOT NULL FK | References `meetings(id)` ON DELETE CASCADE |
| `label` | TEXT NOT NULL | Honest generic label (`Speaker 1`, `Speaker 2`, `Unknown Speaker`) |
| `uncertain` | INTEGER NOT NULL DEFAULT 0 | Boolean flag (`0`/`1`) when attribution confidence is low |

### 3.3 `transcript_segments`
| Column | Type | Notes |
|---|---|---|
| `id` | TEXT PK | Stable segment ID (`S1`, `S2`, ... scoped or prefixed per meeting) |
| `meeting_id` | TEXT NOT NULL FK | References `meetings(id)` ON DELETE CASCADE |
| `stage` | TEXT NOT NULL | `'live'` (fallback) or `'final'` (authoritative batch output) |
| `seq_index` | INTEGER NOT NULL | Deterministic display ordering |
| `start_ms` | INTEGER NOT NULL | Offset from recording start in ms |
| `end_ms` | INTEGER NOT NULL | Offset from recording start in ms |
| `text` | TEXT NOT NULL | Transcript text |
| `speaker_id` | TEXT NULL FK | References `speakers(id)` (`NULL` for live stage) |
| `speaker_uncertain` | INTEGER NOT NULL DEFAULT 0 | Boolean (`0`/`1`) |

### 3.4 `insights`
One row per finalized meeting (replaced atomically on idempotent reprocessing):
| Column | Type | Notes |
|---|---|---|
| `meeting_id` | TEXT PK FK | References `meetings(id)` ON DELETE CASCADE |
| `summary` | TEXT NOT NULL | Executive meeting summary |
| `key_points_json` | TEXT NOT NULL | JSON `string[]` |
| `decisions_json` | TEXT NOT NULL | JSON `Decision[]` (`id`, `title`, `description`, `evidenceSegmentIds`, `verified`) |
| `action_items_json` | TEXT NOT NULL | JSON `ActionItem[]` (`id`, `task`, `assignee` \| `null`, `deadline` \| `null`, `evidenceSegmentIds`, `status`, `verified`) |
| `unresolved_issues_json` | TEXT NOT NULL | JSON `UnresolvedIssue[]` (`id`, `issue`, `evidenceSegmentIds`, `verified`) |
| `model_used` | TEXT NOT NULL | Actual Gemini model ID used |
| `generated_at` | INTEGER NOT NULL | Epoch ms |

---

## 4. API & WebSocket Contract

### REST Endpoints
- `GET /api/health` — Liveness & dependency readiness check (never leaks secrets).
- `POST /api/meetings` — Create a new meeting (`{ title, source }`) -> returns `{ id, status, wsUrl }`.
- `GET /api/meetings/:id` — Fetch meeting state, active transcript (`final` if available, else `live`), speakers, and insights.
- `PATCH /api/meetings/:id` — Update title or stop metadata (`{ title?, endedAt?, durationMs? }`).
- `POST /api/meetings/:id/audio` — Upload recorded audio (`multipart/form-data`) and trigger Stage 2 + Stage 3 processing; returns `202 Accepted` with updated meeting status.
- `POST /api/meetings/:id/retry` — Retry failed/partial processing (reuses preserved temporary audio if present, or runs intelligence on existing transcript).
- `POST /api/meetings/:id/share` — Generate (or return existing) `shareToken` and relative share path `/s/:token`.
- `GET /api/share/:token` — **Read-only public endpoint.** Returns sanitized `{ title, startedAt, durationMs, source, status, speakers, transcript, insights, sharedAt }`. Returns `404` on invalid/missing token.

### WebSocket Protocol (`/ws/transcribe/:meetingId`)
- **Client -> Server:**
  - Binary frames: raw 16-bit signed LE mono PCM chunks at 16kHz.
  - JSON control frames: `{ type: "pause" }`, `{ type: "resume" }`, `{ type: "stop" }`.
- **Server -> Client:**
  - `{ type: "ready", meetingId }`
  - `{ type: "interim", text, elapsedMs }`
  - `{ type: "final", segment: { id, seqIndex, startMs, endMs, text } }`
  - `{ type: "status", state: "connected" | "reconnecting" | "degraded" }`
  - `{ type: "error", code, message, recoverable }`

---

## 5. Two-Stage Transcription & Evidence Verification Rules

1. **Stage 1 (Live):** Streams PCM to `gemini-3.5-transcribe-live`. Assigns elapsed recording timestamps on the server/client clock (pauses excluded). Persists committed segments with `stage = 'live'` and `speaker_id = NULL`.
2. **Stage 2 (Batch):** On stop & audio upload, submits the audio file to `gemini-3.5-transcribe`. Maps speakers (`Speaker 1`, `Speaker 2`, ...) and timestamps into `stage = 'final'` segments.
   - If Stage 2 succeeds: `stage = 'final'` becomes authoritative; temporary audio file is deleted after insights succeed (or after Stage 2 if insights use transcript text only — wait until insights succeed so full retry remains possible if needed).
   - If Stage 2 fails: meeting enters `partial` / `failed` state, `stage = 'live'` segments remain intact, and temporary audio is retained for retry.
3. **Stage 3 (Intelligence & Deterministic Verification):**
   - Model extracts summary, key points, confirmed decisions (never proposals/rejections), action items (`null` when owner/deadline absent), and unresolved issues, referencing transcript segment IDs (`S1`, `S2`, ...).
   - Backend validates every `evidenceSegmentIds` array against persisted transcript segment IDs for that `meetingId`.
   - Any item referencing nonexistent IDs or containing zero valid evidence IDs has `verified` forced to `false` by code.
