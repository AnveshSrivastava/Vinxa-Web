import { useEffect, useRef, useState } from 'react';
import { Mic, Monitor, Pause, Play, Square, AlertCircle } from 'lucide-react';
import { AudioCaptureEngine } from '../audio/AudioCaptureEngine';
import type { AudioSourceMode, CaptureStatus, RecordedAudioResult } from '../audio/types';

function formatDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function App() {
  const engineRef = useRef<AudioCaptureEngine | null>(null);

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
    return () => {
      void engineRef.current?.dispose();
    };
  }, []);

  const isActive =
    status === 'requesting_permission' ||
    status === 'recording' ||
    status === 'paused' ||
    status === 'stopping';

  async function handleStart() {
    setErrorMsg(null);
    setNoticeMsg(null);
    setRecorded(null);
    setPcmChunks(0);
    setPcmBytes(0);
    setElapsedMs(0);

    await engineRef.current?.dispose();

    const engine = new AudioCaptureEngine({
      onStatusChange: (next) => setStatus(next),
      onLevel: (rms) => setRmsLevel(rms),
      onPcmChunk: (chunk, tMs) => {
        setPcmChunks((c) => c + 1);
        setPcmBytes((b) => b + chunk.byteLength);
        setElapsedMs(tMs);
      },
      onError: (err) => {
        setErrorMsg(`[${err.code}] ${err.message}`);
      },
      onStopped: (result) => {
        setElapsedMs(result.durationMs);
        setRecorded(result);
        if (result.stoppedReason === 'track_ended') {
          setNoticeMsg('Audio source stopped externally (e.g., "Stop sharing"). Recording was preserved cleanly.');
        }
      },
    });

    engineRef.current = engine;
    try {
      await engine.start(source);
      setSampleRate(engine.getSampleRate());
      setMimeType(engine.getActiveMimeType());
    } catch {
      // Error already surfaced via onError callback
    }
  }

  function handlePause() {
    engineRef.current?.pause();
    if (engineRef.current) {
      setElapsedMs(engineRef.current.getElapsedMs());
    }
  }

  function handleResume() {
    engineRef.current?.resume();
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
        <h1>Vinxa Web — Phase 2 Audio Capture Verification</h1>
        <p className="muted">
          Minimal capture harness verifying <code>getUserMedia</code>, <code>getDisplayMedia</code>,{' '}
          <code>MediaRecorder</code> preservation, and 16kHz mono PCM <code>AudioWorklet</code> output.
        </p>
      </section>

      <section className="card">
        <div className="row" style={{ marginBottom: 14 }}>
          <button
            type="button"
            className={source === 'microphone' ? 'active' : ''}
            disabled={isActive}
            onClick={() => setSource('microphone')}
          >
            <Mic size={16} /> Microphone
          </button>
          <button
            type="button"
            className={source === 'tab' ? 'active' : ''}
            disabled={isActive}
            onClick={() => setSource('tab')}
          >
            <Monitor size={16} /> Browser Tab
          </button>
        </div>

        <div className="row">
          <button
            type="button"
            className="primary"
            disabled={isActive}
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
            <span>{status}</span>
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
          <div className="row" style={{ marginTop: 10 }}>
            <a href={playbackUrl} download={`vinxa-test-${recorded.source}.webm`}>
              Download Recording
            </a>
          </div>
        </section>
      )}
    </main>
  );
}
