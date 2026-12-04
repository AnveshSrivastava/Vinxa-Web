# Vinxa Web — End-to-End QA & Live Demo Guide

## 1. Verified QA Matrix

| Check | Status | Method / Evidence |
|---|---|---|
| TypeScript (`tsc` Node + Client) | PASS | `npm run typecheck` exited `0` |
| Unit & Route Tests (`vitest`) | PASS | `14` test files, `35/35` tests passed |
| Production Bundle (`vite build`) | PASS | `dist/` built cleanly (`index.html`, CSS, JS, `worklets/pcm-processor.js`) |
| Secret & Bundle Audit | PASS | Zero `GEMINI_API_KEY` or real `AIza` keys in `dist/`, `src/client/`, `src/audio/`, `src/transcription/`, or tracked Git files; `.env` & `storage/` gitignored |
| Real Gemini Live WS Relay | PASS | `npm run validate:ws-relay` streamed `speech_sample.pcm` (`21` interims, `2` finals) |
| Real Batch Diarization (`.wav` & Chrome `audio/webm;codecs=opus`) | PASS | `gemini-3.5-transcribe` (`v1alpha`) returned `Speaker 1` & `Speaker 2` with ms timestamps; temp audio auto-deleted |
| 9-Case Adversarial Intelligence | PASS | `npm run validate:intelligence` (`gemini-3.5-flash`, `LOW` thinking, `6,758 ms`, 100% `verified: true`) |
| Permission Denied Drill (Chrome) | PASS | Fresh Chrome without auto-grant showed `"Microphone permission was denied..."` alert |
| WS Drop Survival Drill (Chrome) | PASS | Killed backend mid-recording → UI showed `Live Degraded` banner while `Recording` continued |
| Missing Tab Audio Guard (`MISSING_AUDIO_TRACK`) | PASS (Vitest) | Unit-tested in `AudioCaptureEngine.test.ts`; interactive browser checkbox check listed below |
| Non-Mock Demo Seed + Server Restart + Incognito Share | PASS | `npm run demo:seed` persisted `Speaker 1`/`Speaker 2` report in SQLite; survived server restart; owner + incognito `/s/:token` verified with `consoleErrors: []` |
| Docker Image Build & Container Run | NOT TESTED LOCALLY | `Dockerfile` and `.dockerignore` created; local Docker daemon was not running (`DOCKER_DAEMON_NOT_RUNNING`) |
| Microsoft Edge & Physical Tab Picker | MANUAL CHECKLIST | Edge is not installed on this macOS machine; run checklist below on target demo browser |

---

## 2. Pre-Demo Preparation & Fallback Rehearsal

1. Build and pre-seed a real non-mock fallback report into SQLite:
   ```bash
   npm run build
   npm run demo:seed
   ```
2. Copy the printed `Owner URL` and `Share URL` as instant backups in case venue Wi-Fi or mic hardware fails.
3. Start the production server:
   ```bash
   npm start
   ```

---

## 3. Live 8-Step Demonstration Script

1. **Open Vinxa Web:** Navigate to `http://localhost:3001` in desktop **Chrome** or **Edge**.
2. **Start a Meeting:** Enter a title (e.g., *"Q1 Launch Sync"*), select **Microphone** (or **Browser Tab** with *"Share tab audio"* checked), acknowledge the recording notice, and click **Start Meeting Recording**.
3. **Capture Real Two-Person Conversation:** Have two participants speak clearly for ~15–20 seconds (or play `fixtures/audio/two_speaker_sample.wav` in a shared browser tab).
4. **Watch Live Transcription:** Point out the live audio level meter, pause-aware timer, committed timestamped segments (`S1`, `S2`), and provisional live text.
5. **Stop Recording:** Click **Stop & Generate Notes** to transition to the Processing view.
6. **Review Enriched Report:** Show speaker-attributed transcript (`Speaker 1`, `Speaker 2`), Summary, Key Points, Confirmed Decisions (`Verified` badges), and Action Items (`Unassigned`/`No deadline` when absent).
7. **Demonstrate Evidence Navigation:** Click any `[S1]` / `[S2]` evidence pill to scroll directly to and highlight the supporting transcript quote, then toggle an action item or edit the title.
8. **Open Shareable Notes URL:** Click **Generate Share Link**, highlight the public-access disclosure, and open `/s/:token` in an incognito window (or second browser) to demonstrate read-only cross-browser access.

---

## 4. Manual Checklist for Microsoft Edge & Interactive Tab Audio

Run once on your demo laptop before presenting:
- [ ] In Chrome and/or Microsoft Edge, start a **Browser Tab** recording **without** checking `"Share tab audio"` → confirm immediate `[MISSING_AUDIO_TRACK]` guidance.
- [ ] Start a **Browser Tab** recording **with** `"Share tab audio"` checked while playing audio in another tab → confirm live meter reacts, live transcript updates, and finalized report plays/processes cleanly.
- [ ] If deploying via Docker on a remote host, confirm `/data` is backed by a persistent disk volume and verify `GET /api/health` returns `{"ok":true,"geminiConfigured":true,...}`.
