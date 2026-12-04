# Phase 1 — Gemini Integration Validation Report

**Date:** 2026-12-04  
**SDK:** `@google/genai` `3.7.0`  
**Fixtures:**
- `fixtures/audio/speech_sample.pcm` / `.wav` — 11.03s, 16kHz 16-bit mono synthetic speech (`Daniel`)
- `fixtures/audio/two_speaker_sample.wav` — 20.69s, 16kHz 16-bit mono synthetic 2-speaker dialogue (`Daniel` & `Flo`, 4 turns with 1s pauses)

> **Important Distinction:** All speech tests used clean synthetic TTS voices to verify API mechanics, latency, and structural payloads. Real-world acoustic accuracy (background noise, overlapping speech, room echo) remains to be evaluated with live mic/tab audio in Phases 2–4.

---

## 1. Model Accessibility (`models.list()` + Direct Probing)

- `models.list()` returned **28 models** on the active API key (including `gemini-3.5-flash`, `gemini-3.5-flash-lite`, `gemini-3.6-flash`, `gemini-3.7-flash`, `gemini-3.8-flash`, `gemini-4-*`).
- **`gemini-2.5-flash`** returned **`404 NOT_FOUND`** (`"no longer available to new users"`). Replaced with **`gemini-3.5-flash`** (aliased by backend as `gemini-3.6-flash`) and tested **`gemini-3.5-flash-lite`** as a fast option.
- **`gemini-3.5-transcribe-live`** and **`gemini-3.5-transcribe`** are NOT returned in `models.list()`, yet both are **accessible when invoked on the right API version**:
  - `gemini-3.5-transcribe-live`: works on **`v1beta`** via `ai.live.connect()`.
  - `gemini-3.5-transcribe`: works on **`v1alpha`** via `ai.models.generateContent()` with `audioTranscriptionConfig` (on `v1beta`, `audioTranscriptionConfig` failed with `400 Unknown name`, plain calls returned `404` or transient `503 UNAVAILABLE`, and `interactions.create` returned `404`).

---

## 2. Live Transcription (`gemini-3.5-transcribe-live`, `v1beta`)

Streamed `speech_sample.pcm` in 100ms chunks (3200 bytes/chunk, `audio/pcm;rate=16000`).

| Mode | Connect Latency | Time to 1st Interim | Time to 1st Final | Interim Events | Final Events |
|---|---|---|---|---|---|
| `SMART` | 760 ms | 759 ms | 10,756 ms | 21 | 2 |
| `VERBATIM` | 261 ms | 951 ms | 10,866 ms | 21 | 2 |

**Critical Observed Behavior:**
- **Interim events** arrive via `serverContent.interimInputTranscription.text` in `< 1s` and grow cumulatively within an utterance (`"Hello"` -> `"Hello team."` -> `"Hello team, let us review"`).
- **Final events** arrive via `serverContent.inputTranscription.text`:
  - In `SMART` mode, both final events emitted the full utterance with a trailing revision (`"Friday"` corrected to `"Wednesday"` in event 2), repeating earlier text rather than emitting purely incremental deltas.
  - In `VERBATIM` mode, event 1 emitted the first clause and event 2 emitted `"Wednesday"`.
  - **Transcription accuracy note:** In both modes, `"by Wednesday"` was truncated/altered slightly (`"prepare the revised prototype"` then `"Wednesday"`), confirming the brief's assumption that Stage 1 live output is provisional and Stage 2 batch is needed as the authoritative transcript.
- No speaker labels or word timestamps were emitted by Live.

---

## 3. Batch Transcription (`gemini-3.5-transcribe`, `v1alpha`)

Uploaded `two_speaker_sample.wav` via `ai.files.upload()` (`2992 ms`), then invoked `gemini-3.5-transcribe` on `v1alpha` with:
```ts
audioTranscriptionConfig: {
  mode: AudioTranscriptionConfigMode.VERBATIM,
  diarization: true,
  wordTimestamp: true,
}
```

- **Batch generation latency:** `3070 ms`
- **Token usage:** `promptTokenCount: 519` (`518` audio + `1` text), `candidatesTokenCount: 51`
- **Returned structure:** `candidates[0].content.parts[]`, where each speaker turn is an object containing `part.audioTranscription` (`text`, `speakerLabel`, `words[{ word, startOffset, endOffset }]`):
  1. `spk:0` `[0s -> 4.600s]`: `"Good morning everyone. Can we lock in the launch date for the redesigned dashboard?"`
  2. `spk:1` `[5.700s -> 10.100s]`: `"Yes, let us proceed with launching the redesigned dashboard on Friday."`
  3. `spk:0` `[11.500s -> 15.100s]`: `"Great. Who is going to handle the final prototype review?"`
  4. `spk:1` `[16.100s -> 20.200s]`: `"Rahul will prepare the revised prototype by Wednesday afternoon."`
- **Result:** 4/4 turns cleanly separated (`spk:0` / `spk:1`), verbatim text 100% accurate on synthetic audio, and word-level offsets present for every word.

---

## 4. Structured JSON Intelligence (`gemini-3.5-flash` & `gemini-3.5-flash-lite`)

Tested on an 8-segment transcript (`S1`–`S8`) containing a confirmed decision, unapproved proposal, rejected proposal, explicit action item, unassigned action item, and unresolved topic:

| Model | Latency | Zod Schema Valid | Evidence IDs Valid | Extraction Quality |
|---|---|---|---|---|
| `gemini-3.5-flash` (reported `gemini-3.6-flash`) | 17,223 ms | Yes | Yes (`100%`) | Confirmed 2 decisions (`S5`, `S8` retention), rejected proposal not promoted, kept unapproved Jan 15 mobile date in `unresolvedIssues` (`S2,S3,S4`), extracted Rahul/`Wednesday` (`S6`) and unassigned audit with `assignee: null`, `deadline: null` (`S7`). |
| `gemini-3.5-flash-lite` | 2,490 ms | Yes | Yes (`100%`) | Faster (~7x); extracted decisions and Rahul action item accurately; placed unassigned audit under `unresolvedIssues` rather than `actionItems`. |

**Recommendation:** Default intelligence model to `gemini-3.5-flash` (higher extraction completeness), configurable via `GEMINI_INTELLIGENCE_MODEL`.

---

## 5. Error & Connection Handling

- **Invalid API key (`generateContent`):** Rejected immediately with `400 INVALID_ARGUMENT` (`reason: API_KEY_INVALID`).
- **Invalid API key (`live.connect`):** Socket triggered `onopen` followed immediately by `onclose: code=1007, reason="API key not valid. Please pass a valid API key."`.
- **Interrupted Live WebSocket stream:** Calling `session.close()` mid-stream closed cleanly (`code=1000`), and subsequent `sendRealtimeInput` calls did not throw uncaught exceptions.
- **Transient service load:** Observed `503 UNAVAILABLE` once during `v1beta` batch probing, confirming Stage 2 needs bounded retries with exponential backoff plus Stage 1 fallback preservation.

---

## 6. Architecture Implications (Minor Adjustments Only)

No major architecture changes are required; two concrete SDK rules must be carried into Phases 3–5:
1. **Separate client `apiVersion` instances:** Use `v1beta` for `gemini-3.5-transcribe-live` and `gemini-3.5-flash`, and **`v1alpha`** specifically for `gemini-3.5-transcribe` batch calls (with Files API uploads using the default client).
2. **Stage 1 deduplication rule:** Because `gemini-3.5-transcribe-live` in `SMART` mode can re-emit revised full-utterance `inputTranscription` events within a turn, Phase 3 must treat `VERBATIM` vs `SMART` event updates carefully (replacing/updating the active turn buffer rather than blindly appending duplicate segments).
