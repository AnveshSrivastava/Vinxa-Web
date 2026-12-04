import { useEffect, useRef, useState } from 'react';
import { Mic, Monitor, Pause, Play, Square, AlertCircle, RotateCw, Share2, Copy } from 'lucide-react';
import { AudioCaptureEngine } from '../audio/AudioCaptureEngine';
import type { AudioSourceMode, CaptureStatus, RecordedAudioResult } from '../audio/types';
import type {
  LiveConnectionState,
  LiveTranscriptSegment,
  MeetingDto,
  ShareLinkResponse,
} from '../shared/protocol';
import { LiveTranscriptionClient } from '../transcription/LiveTranscriptionClient';
import { SharedReportView } from './SharedReportView';

function formatDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function App() {
  const shareMatch = window.location.pathname.match(/^\/s\/([^/]+)$/);
  if (shareMatch) {
    return <SharedReportView token={decodeURIComponent(shareMatch[1])} />;
  }

  return <OwnerWorkspaceView />;
}

function OwnerWorkspaceView() {
  const engineRef = useRef<AudioCaptureEngine | null>(null);
  const liveClientRef = useRef<LiveTranscriptionClient | null>(null);
  const activeMeetingIdRef = useRef<string | null>(null);

  const [source, setSource] = useState<AudioSourceMode>('microphone');
  const [status, setStatus] = useState<CaptureStatus>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [rmsLevel, setRmsLevel] = useState(0);
  const [pcmChunks, setPcmChunks] = useState(0);
  const [pcmBytes, setPcmBytes] = useState(0);
  const [sampleRate, setSampleRate] = useState<number | null>(null);
  const [mimeType, setMimeType] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [recorded, setRecorded] = useState<RecordedAudioResult | null>(null);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);

  const [liveState, setLiveState] = useState<LiveConnectionState>('idle');
  const [liveDetail, setLiveDetail] = useState<string | null>(null);
  const [segments, setSegments] = useState<LiveTranscriptSegment[]>([]);
  const [interimText, setInterimText] = useState('');

  const [meeting, setMeeting] = useState<MeetingDto | null>(null);
  const [isEnriching, setIsEnriching] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [sharePath, setSharePath] = useState<string | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);

  useEffect(() => {
    if (!recorded) {
      setPlaybackUrl(null);
      return;
    }
    const url = URL.createObjectURL(recorded.blob);
    setPlaybackUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [recorded]);

  useEffect(() => {
    if (status !== 'recording') return;
    const timer = window.setInterval(() => {
      if (engineRef.current) {
        setElapsedMs(engineRef.current.getElapsedMs());
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [status]);

  useEffect(() => {
    const pathMatch = window.location.pathname.match(/^\/meetings\/([A-Za-z0-9_-]+)$/);
    const params = new URLSearchParams(window.location.search);
    const initialId = pathMatch?.[1] ?? params.get('meetingId');
    if (!initialId) return;
    void fetch(`/api/meetings/${encodeURIComponent(initialId)}`)
      .then(async (r) => {
        if (!r.ok) return;
        const data = (await r.json()) as MeetingDto;
        setMeeting(data);
        if (data.shareToken) {
          setSharePath(`/s/${data.shareToken}`);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      liveClientRef.current?.dispose();
      void engineRef.current?.dispose();
    };
  }, []);

  const isActive =
    status === 'requesting_permission' ||
    status === 'recording' ||
    status === 'paused' ||
    status === 'stopping';

  async function uploadAndEnrich(meetingId: string, result: RecordedAudioResult) {
    setIsEnriching(true);
    try {
      const form = new FormData();
      form.append('audio', result.blob, `recording-${meetingId}.webm`);
      form.append('durationMs', String(result.durationMs));
      form.append('endedAt', String(Date.now()));

      const res = await fetch(`/api/meetings/${encodeURIComponent(meetingId)}/audio`, {
        method: 'POST',
        body: form,
      });
      const data = (await res.json()) as MeetingDto & { error?: string; meeting?: MeetingDto };

      if (!res.ok) {
        if (data.meeting) setMeeting(data.meeting);
        setNoticeMsg(
          `Batch enrichment failed: ${data.error ?? 'Unknown error'}. Live transcript (if any) and audio were retained for retry.`
        );
      } else {
        setMeeting(data);
      }
    } catch (err) {
      setNoticeMsg(
        `Upload/enrichment request failed: ${err instanceof Error ? err.message : String(err)}`
      );
    } finally {
      setIsEnriching(false);
    }
  }

  async function handleRetryEnrichment() {
    if (!meeting) return;
    setIsEnriching(true);
    setNoticeMsg(null);
    try {
      const res = await fetch(`/api/meetings/${encodeURIComponent(meeting.id)}/retry`, {
        method: 'POST',
      });
      const data = (await res.json()) as MeetingDto & { error?: string; meeting?: MeetingDto };
      if (!res.ok) {
        if (data.meeting) setMeeting(data.meeting);
        setNoticeMsg(`Retry failed: ${data.error ?? 'Unknown error'}`);
      } else {
        setMeeting(data);
      }
    } catch (err) {
      setNoticeMsg(`Retry request failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsEnriching(false);
    }
  }

  async function handleReanalyze() {
    if (!meeting) return;
    setIsAnalyzing(true);
    setNoticeMsg(null);
    try {
      const res = await fetch(`/api/meetings/${encodeURIComponent(meeting.id)}/analyze`, {
        method: 'POST',
      });
      const data = (await res.json()) as MeetingDto & { error?: string; meeting?: MeetingDto };
      if (!res.ok) {
        if (data.meeting) setMeeting(data.meeting);
        setNoticeMsg(`Analysis failed: ${data.error ?? 'Unknown error'}`);
      } else {
        setMeeting(data);
      }
    } catch (err) {
      setNoticeMsg(`Analysis request failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setIsAnalyzing(false);
    }
  }

  async function handleGenerateShare() {
    if (!meeting) return;
    setCopiedShare(false);
    try {
      const res = await fetch(`/api/meetings/${encodeURIComponent(meeting.id)}/share`, {
        method: 'POST',
      });
      if (!res.ok) {
        throw new Error(`Share failed (${res.status})`);
      }
      const data = (await res.json()) as ShareLinkResponse;
      setSharePath(data.sharePath);
      setMeeting((prev) => (prev ? { ...prev, shareToken: data.shareToken } : prev));
    } catch (err) {
      setNoticeMsg(`Share link generation failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function handleCopyShareUrl() {
    if (!sharePath) return;
    const fullUrl = `${window.location.origin}${sharePath}`;
    await navigator.clipboard?.writeText(fullUrl).catch(() => {});
    setCopiedShare(true);
  }

  async function handleStart() {
    setErrorMsg(null);
    setNoticeMsg(null);
    setRecorded(null);
    setPcmChunks(0);
    setPcmBytes(0);
    setElapsedMs(0);
    setSegments([]);
    setInterimText('');
    setLiveDetail(null);
    setMeeting(null);
    setSharePath(null);
    setCopiedShare(false);

    liveClientRef.current?.dispose();
    await engineRef.current?.dispose();

    let meetingId: string;
    try {
      const res = await fetch('/api/meetings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Phase 4 Test Meeting', source }),
      });
      if (!res.ok) {
        throw new Error(`Failed to initialize meeting (${res.status})`);
      }
      const created = (await res.json()) as MeetingDto;
      meetingId = created.id;
      setMeeting(created);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create meeting session');
      return;
    }

    activeMeetingIdRef.current = meetingId;

    const liveClient = new LiveTranscriptionClient(meetingId, {
      onStateChange: (next, detail) => {
        setLiveState(next);
        setLiveDetail(detail ?? null);
      },
      onInterim: (text) => {
        setInterimText(text);
      },
      onSegmentsChange: (nextSegments) => {
        setSegments(nextSegments);
      },
      onError: (msg) => {
        setLiveDetail(msg);
      },
    });
    liveClientRef.current = liveClient;

    const engine = new AudioCaptureEngine({
      onStatusChange: (next) => setStatus(next),
      onLevel: (rms) => setRmsLevel(rms),
      onPcmChunk: (chunk, tMs) => {
        setPcmChunks((c) => c + 1);
        setPcmBytes((b) => b + chunk.byteLength);
        setElapsedMs(tMs);
        liveClient.sendPcmChunk(chunk, tMs);
      },
      onError: (err) => {
        setErrorMsg(`[${err.code}] ${err.message}`);
      },
      onStopped: (result) => {
        setElapsedMs(result.durationMs);
        setRecorded(result);
        setInterimText('');
        liveClient.stop();
        if (result.stoppedReason === 'track_ended') {
          setNoticeMsg('Audio source stopped externally (e.g., "Stop sharing"). Recording was preserved cleanly.');
        }
        const id = activeMeetingIdRef.current;
        if (id && result.sizeBytes >= 100) {
          void uploadAndEnrich(id, result);
        }
      },
    });

    engineRef.current = engine;
    try {
      await engine.start(source);
      setSampleRate(engine.getSampleRate());
      setMimeType(engine.getActiveMimeType());
      liveClient.connect();
    } catch {
      liveClient.dispose();
    }
  }

  function handlePause() {
    engineRef.current?.pause();
    liveClientRef.current?.pause();
    if (engineRef.current) {
      setElapsedMs(engineRef.current.getElapsedMs());
    }
  }

  function handleResume() {
    engineRef.current?.resume();
    liveClientRef.current?.resume();
  }

  async function handleStop() {
    if (!engineRef.current) return;
    try {
      await engineRef.current.stop();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }

  const levelPct = Math.min(100, Math.round(rmsLevel * 450));

  return (
    <main className="container">
      <section className="card">
        <h1>Vinxa Web — Phase 5 Meeting Intelligence Verification</h1>
        <p className="muted">
          Captures audio, streams live transcription, runs speaker-aware batch transcription, and generates evidence-linked meeting intelligence.
        </p>
      </section>

      <section className="card">
        <div className="row" style={{ marginBottom: 14 }}>
          <button
            type="button"
            className={source === 'microphone' ? 'active' : ''}
            disabled={isActive || isEnriching}
            onClick={() => setSource('microphone')}
          >
            <Mic size={16} /> Microphone
          </button>
          <button
            type="button"
            className={source === 'tab' ? 'active' : ''}
            disabled={isActive || isEnriching}
            onClick={() => setSource('tab')}
          >
            <Monitor size={16} /> Browser Tab
          </button>
        </div>

        <div className="row">
          <button
            type="button"
            className="primary"
            disabled={isActive || isEnriching}
            onClick={() => void handleStart()}
          >
            <Play size={16} /> Start Capture
          </button>
          <button type="button" disabled={status !== 'recording'} onClick={handlePause}>
            <Pause size={16} /> Pause
          </button>
          <button type="button" disabled={status !== 'paused'} onClick={handleResume}>
            <Play size={16} /> Resume
          </button>
          <button
            type="button"
            className="danger"
            disabled={status !== 'recording' && status !== 'paused'}
            onClick={() => void handleStop()}
          >
            <Square size={16} /> Stop
          </button>
        </div>

        <div className="meter-track" aria-label="Input audio level">
          <div className="meter-fill" style={{ width: `${levelPct}%` }} />
        </div>

        <div className="stats">
          <div className="stat">
            <strong>Status</strong>
            <span>{isEnriching ? 'enriching' : status}</span>
          </div>
          <div className="stat">
            <strong>Active Duration</strong>
            <span>{formatDuration(elapsedMs)}</span>
          </div>
          <div className="stat">
            <strong>16kHz PCM Chunks</strong>
            <span>
              {pcmChunks} ({(pcmBytes / 1024).toFixed(1)} KB)
            </span>
          </div>
          <div className="stat">
            <strong>Native Rate / Codec</strong>
            <span>
              {sampleRate ? `${sampleRate} Hz` : '—'} / {mimeType || '—'}
            </span>
          </div>
        </div>
      </section>

      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: 16 }}>Live Transcript (Stage 1)</h2>
          <span className={`badge ${liveState}`}>WS: {liveState}</span>
        </div>
        {liveState === 'degraded' && (
          <div className="notice" style={{ marginTop: 10 }} role="status">
            Live transcription unavailable ({liveDetail ?? 'connection lost'}) — audio recording continues normally.
          </div>
        )}
        <div className="transcript-box" aria-live="polite">
          {segments.length === 0 && !interimText && (
            <p className="muted">
              {status === 'recording' ? 'Listening for speech...' : 'Start capture to view live transcription.'}
            </p>
          )}
          {segments.map((seg) => (
            <div key={seg.id} className="transcript-line">
              <span className="transcript-ts">
                [{formatDuration(seg.startMs)}] {seg.id}
              </span>
              <span>{seg.text}</span>
            </div>
          ))}
          {interimText && (
            <div className="transcript-interim">
              <span className="transcript-ts">[live]</span>
              {interimText}
            </div>
          )}
        </div>
      </section>

      {errorMsg && (
        <div className="alert row" role="alert">
          <AlertCircle size={18} />
          <span>{errorMsg}</span>
        </div>
      )}

      {noticeMsg && (
        <div className="notice" role="status">
          {noticeMsg}
        </div>
      )}

      {meeting && (isEnriching || meeting.status === 'completed' || meeting.status === 'partial' || meeting.status === 'failed') && (
        <section className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>
              Final Enriched Transcript (Stage 2) — {meeting.status}
            </h2>
            {meeting.canRetry && (
              <button
                type="button"
                disabled={isEnriching}
                onClick={() => void handleRetryEnrichment()}
              >
                <RotateCw size={15} /> Retry Enrichment
              </button>
            )}
          </div>
          {isEnriching && <p className="muted">Uploading and processing audio with Gemini batch transcription...</p>}
          {!isEnriching && meeting.processingError && (
            <p className="muted" style={{ color: '#991b1b', marginTop: 6 }}>
              Error: {meeting.processingError} (Retry count: {meeting.retryCount})
            </p>
          )}
          {meeting.audioDeletedAt && (
            <p className="muted" style={{ marginTop: 4 }}>
              Temporary audio cleaned up automatically after processing.
            </p>
          )}
          <div className="transcript-box">
            {meeting.transcript.length === 0 && (
              <p className="muted">No finalized segments available yet.</p>
            )}
            {meeting.transcript.map((seg) => (
              <div key={`${seg.stage}-${seg.id}`} className="transcript-line">
                <span className="transcript-ts">
                  [{formatDuration(seg.startMs)}–{formatDuration(seg.endMs)}] {seg.id}
                </span>
                <span className={`speaker-pill ${seg.speakerUncertain ? 'uncertain' : ''}`}>
                  {seg.speakerLabel ?? 'Unassigned'}
                  {seg.stage === 'live' ? ' (live fallback)' : seg.speakerUncertain ? ' (uncertain)' : ''}
                </span>
                <span>{seg.text}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {meeting && (meeting.notes || meeting.canAnalyze) && (
        <section className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>Meeting Intelligence (Stage 3)</h2>
            <div className="row">
              {meeting.canAnalyze && (
                <button
                  type="button"
                  disabled={isEnriching || isAnalyzing}
                  onClick={() => void handleReanalyze()}
                >
                  <RotateCw size={15} /> {isAnalyzing ? 'Analyzing...' : 'Re-run Analysis'}
                </button>
              )}
              <button
                type="button"
                className="primary"
                disabled={isEnriching || isAnalyzing}
                onClick={() => void handleGenerateShare()}
              >
                <Share2 size={15} /> {sharePath ? 'Share Link Ready' : 'Generate Share Link'}
              </button>
            </div>
          </div>

          {sharePath && (
            <div className="notice" style={{ marginTop: 10 }} role="note">
              <div style={{ marginBottom: 6 }}>
                Anyone with this link can view this report in read-only mode:
              </div>
              <div className="row">
                <a href={sharePath} target="_blank" rel="noreferrer">
                  {window.location.origin}{sharePath}
                </a>
                <button type="button" onClick={() => void handleCopyShareUrl()}>
                  <Copy size={14} /> {copiedShare ? 'Copied' : 'Copy Link'}
                </button>
              </div>
            </div>
          )}

          {!meeting.notes && (
            <p className="muted" style={{ marginTop: 8 }}>
              No meeting notes generated yet. Click Re-run Analysis to extract summary, decisions, and action items.
            </p>
          )}

          {meeting.notes && (
            <>
              <div className="notes-section">
                <h3>Summary</h3>
                <p className="muted" style={{ color: '#0f172a' }}>{meeting.notes.summary}</p>
              </div>

              <div className="notes-section">
                <h3>Key Points</h3>
                <ul className="notes-list">
                  {meeting.notes.keyPoints.map((kp, i) => (
                    <li key={i}>{kp}</li>
                  ))}
                </ul>
              </div>

              <div className="notes-section">
                <h3>Confirmed Decisions ({meeting.notes.decisions.length})</h3>
                {meeting.notes.decisions.length === 0 ? (
                  <p className="muted">No confirmed decisions extracted.</p>
                ) : (
                  <ul className="notes-list">
                    {meeting.notes.decisions.map((d) => (
                      <li key={d.id}>
                        <span className={`badge ${d.verified ? 'verified' : 'unverified'}`} style={{ marginRight: 6 }}>
                          {d.verified ? 'Verified' : 'Unverified'}
                        </span>
                        <strong>{d.title}:</strong> {d.description}
                        {d.evidenceSegmentIds.map((segId) => (
                          <span key={segId} className="evidence-tag">{segId}</span>
                        ))}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="notes-section">
                <h3>Action Items ({meeting.notes.actionItems.length})</h3>
                {meeting.notes.actionItems.length === 0 ? (
                  <p className="muted">No action items extracted.</p>
                ) : (
                  <ul className="notes-list">
                    {meeting.notes.actionItems.map((a) => (
                      <li key={a.id}>
                        <span className={`badge ${a.verified ? 'verified' : 'unverified'}`} style={{ marginRight: 6 }}>
                          {a.verified ? 'Verified' : 'Unverified'}
                        </span>
                        {a.task} — <strong>Owner:</strong> {a.assignee ?? 'Unassigned'} ·{' '}
                        <strong>Due:</strong> {a.deadline ?? 'No deadline'}
                        {a.evidenceSegmentIds.map((segId) => (
                          <span key={segId} className="evidence-tag">{segId}</span>
                        ))}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="notes-section">
                <h3>Unresolved Issues ({meeting.notes.unresolvedIssues.length})</h3>
                {meeting.notes.unresolvedIssues.length === 0 ? (
                  <p className="muted">None.</p>
                ) : (
                  <ul className="notes-list">
                    {meeting.notes.unresolvedIssues.map((u) => (
                      <li key={u.id}>
                        <span className={`badge ${u.verified ? 'verified' : 'unverified'}`} style={{ marginRight: 6 }}>
                          {u.verified ? 'Verified' : 'Unverified'}
                        </span>
                        {u.issue}
                        {u.evidenceSegmentIds.map((segId) => (
                          <span key={segId} className="evidence-tag">{segId}</span>
                        ))}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {recorded && playbackUrl && (
        <section className="card">
          <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>Preserved Recording Output</h2>
          <p className="muted">
            Source: <strong>{recorded.source}</strong> · Duration:{' '}
            <strong>{(recorded.durationMs / 1000).toFixed(2)}s</strong> · Size:{' '}
            <strong>{(recorded.sizeBytes / 1024).toFixed(1)} KB</strong> · MIME:{' '}
            <strong>{recorded.mimeType}</strong> · Stop Reason:{' '}
            <strong>{recorded.stoppedReason}</strong>
          </p>
          <audio controls src={playbackUrl} />
        </section>
      )}
    </main>
  );
}
