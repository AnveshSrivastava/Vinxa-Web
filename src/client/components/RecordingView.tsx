import { useEffect, useRef, useState } from 'react';
import { Bookmark, Globe, Mic, Monitor, Pause, Play, Square, Wifi, WifiOff } from 'lucide-react';
import type { AudioSourceMode, CaptureStatus } from '../../audio/types';
import {
  getLanguageLabel,
  type LiveConnectionState,
  type LiveTranscriptSegment,
  type MeetingBookmark,
  type MeetingLanguage,
} from '../../shared/protocol';
import { formatDuration } from '../format';

interface RecordingViewProps {
  title: string;
  source: AudioSourceMode;
  language: MeetingLanguage;
  bookmarks: readonly MeetingBookmark[];
  status: CaptureStatus;
  elapsedMs: number;
  rmsLevel: number;
  liveState: LiveConnectionState;
  liveDetail: string | null;
  segments: readonly LiveTranscriptSegment[];
  interimText: string;
  onAddBookmark: (label: string) => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
}

const METER_BARS = [0.35, 0.55, 0.75, 0.95, 1.0, 0.85, 0.65, 0.9, 0.7, 0.5, 0.8, 1.0, 0.75, 0.55, 0.4];

export function RecordingView({
  title,
  source,
  language,
  bookmarks,
  status,
  elapsedMs,
  rmsLevel,
  liveState,
  liveDetail,
  segments,
  interimText,
  onAddBookmark,
  onPause,
  onResume,
  onStop,
}: RecordingViewProps) {
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const [bookmarkLabel, setBookmarkLabel] = useState('');
  const isPaused = status === 'paused';
  const signalStrength = Math.min(1, rmsLevel * 4.5);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [segments.length, interimText]);

  const wsBadge =
    liveState === 'connected'
      ? { label: 'Live Transcription', cls: 'bg-[#E7F6EC] text-[#1F6B45] border-[#B7E4C7]', icon: Wifi }
      : liveState === 'reconnecting' || liveState === 'connecting'
        ? { label: 'Connecting…', cls: 'bg-[#FFF0DC] text-[#9A4E12] border-[#F7D3A1]', icon: Wifi }
        : liveState === 'degraded'
          ? { label: 'Live Degraded', cls: 'bg-[#FCE8E6] text-[#A8322D] border-[#F5C2BE]', icon: WifiOff }
          : { label: liveState, cls: 'bg-[#FFF1E6] text-[#7A6256] border-[#F3D8C8]', icon: Wifi };

  const WsIcon = wsBadge.icon;

  function submitBookmark() {
    onAddBookmark(bookmarkLabel);
    setBookmarkLabel('');
  }

  return (
    <div className="min-h-screen px-4 py-6 sm:py-8 bg-[#FFF8F3]">
      <div className="w-full max-w-4xl mx-auto space-y-5">
        <header className="rounded-2xl bg-[#FFFDFB] border border-[#F3D8C8] p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 shadow-sm shadow-[#E8C5B0]/25">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${
                  isPaused
                    ? 'bg-[#FFF0DC] text-[#9A4E12] border-[#F7D3A1]'
                    : 'bg-[#FCE8E6] text-[#A8322D] border-[#F5C2BE]'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    isPaused ? 'bg-[#D97706]' : 'bg-[#E2544D] animate-pulse'
                  }`}
                />
                {isPaused ? 'Paused' : 'Recording'}
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs bg-[#FFF1E6] border border-[#F3D8C8] text-[#7A6256]">
                {source === 'combined' ? (
                  <>
                    <Mic className="w-3 h-3" />
                    <Monitor className="w-3 h-3" />
                    Mic + Tab
                  </>
                ) : source === 'tab' ? (
                  <>
                    <Monitor className="w-3 h-3" />
                    Browser Tab
                  </>
                ) : (
                  <>
                    <Mic className="w-3 h-3" />
                    Microphone
                  </>
                )}
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs bg-[#FFF1E6] border border-[#F3D8C8] text-[#7A6256]">
                <Globe className="w-3 h-3 text-[#7A6256]" />
                {getLanguageLabel(language)}
              </span>
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs border ${wsBadge.cls}`}>
                <WsIcon className="w-3 h-3" />
                {wsBadge.label}
              </span>
            </div>
            <h1 className="text-lg sm:text-xl font-semibold text-[#2D1E17] truncate">{title}</h1>
          </div>

          <div className="flex items-center gap-4">
            <div className="font-mono text-2xl font-semibold tracking-tight text-[#2D1E17] tabular-nums">
              {formatDuration(elapsedMs)}
            </div>
            <div className="flex items-center gap-1 h-7 px-2.5 rounded-lg bg-[#FFF1E6] border border-[#F3D8C8]" aria-label="Input audio meter">
              {METER_BARS.map((weight, idx) => {
                const heightPct = isPaused ? 15 : Math.max(15, Math.round(signalStrength * weight * 100));
                return (
                  <span
                    key={idx}
                    className="w-1 rounded-full bg-[#F4845F] transition-all duration-75"
                    style={{ height: `${heightPct}%` }}
                  />
                );
              })}
            </div>
          </div>
        </header>

        {liveState === 'degraded' && (
          <div
            role="status"
            className="rounded-xl bg-[#FFF0DC] border border-[#F7D3A1] px-4 py-3 text-xs sm:text-sm text-[#9A4E12]"
          >
            Live transcription is temporarily unavailable ({liveDetail ?? 'connection dropped'}), but
            your audio recording is continuing normally and will be processed when you stop.
          </div>
        )}

        <section className="rounded-2xl bg-[#FFFDFB] border border-[#F3D8C8] flex flex-col shadow-sm shadow-[#E8C5B0]/25">
          <div className="px-5 py-3.5 border-b border-[#F3D8C8] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-3">
              <h2 className="text-sm font-medium text-[#2D1E17]">Live Transcript</h2>
              <span className="text-xs text-[#7A6256]">
                {segments.length} {segments.length === 1 ? 'segment' : 'segments'}
              </span>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitBookmark();
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={bookmarkLabel}
                onChange={(e) => setBookmarkLabel(e.target.value)}
                placeholder="Bookmark label (optional)"
                maxLength={120}
                aria-label="Bookmark label"
                className="w-44 sm:w-52 rounded-lg bg-[#FFF1E6]/70 border border-[#F3D8C8] px-2.5 py-1.5 text-xs text-[#2D1E17] placeholder:text-[#9C8174] focus:outline-none focus:ring-1 focus:ring-[#F4845F]"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#FFF0DC] hover:bg-[#FFE5D4] border border-[#F7D3A1] px-3 py-1.5 text-xs font-medium text-[#9A4E12] transition-colors shrink-0"
              >
                <Bookmark className="w-3.5 h-3.5 text-[#E56B45]" />
                <span>Bookmark Moment</span>
              </button>
            </form>
          </div>

          {bookmarks.length > 0 && (
            <div className="px-5 py-2.5 border-b border-[#F3D8C8] bg-[#FFF1E6]/50 flex flex-wrap items-center gap-2">
              <span className="text-[11px] uppercase tracking-wider text-[#7A6256] font-medium">
                Bookmarks:
              </span>
              {bookmarks.map((bm) => (
                <span
                  key={bm.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs bg-[#FFF0DC] border border-[#F7D3A1] text-[#9A4E12]"
                >
                  <Bookmark className="w-3 h-3 text-[#E56B45]" />
                  <span className="font-mono text-[11px] text-[#B84A2B]">
                    {formatDuration(bm.timestampMs)}
                  </span>
                  <span>{bm.label}</span>
                </span>
              ))}
            </div>
          )}

          <div
            className="vinxa-scroll p-5 min-h-[300px] max-h-[55vh] overflow-y-auto space-y-3"
            aria-live="polite"
          >
            {segments.length === 0 && !interimText && (
              <div className="h-48 flex items-center justify-center text-sm text-[#9C8174]">
                {isPaused ? 'Recording paused.' : 'Listening for speech…'}
              </div>
            )}

            {segments.map((seg) => (
              <div key={seg.id} className="flex items-baseline gap-3 text-sm leading-relaxed">
                <span className="font-mono text-xs text-[#9C8174] shrink-0">
                  [{formatDuration(seg.startMs)}] {seg.id}
                </span>
                <p className="text-[#2D1E17]">{seg.text}</p>
              </div>
            ))}

            {interimText && (
              <div className="flex items-baseline gap-3 text-sm leading-relaxed">
                <span className="font-mono text-xs text-[#E56B45] shrink-0">[live]</span>
                <p className="text-[#7A6256] italic">{interimText}</p>
              </div>
            )}
            <div ref={scrollEndRef} />
          </div>

          <div className="px-5 py-4 border-t border-[#F3D8C8] bg-[#FFF1E6]/50 rounded-b-2xl flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#7A6256]">
              Speaker labels and evidence-linked notes are generated after you stop recording.
            </p>
            <div className="flex items-center gap-2.5">
              {isPaused ? (
                <button
                  type="button"
                  onClick={onResume}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#FFFDFB] hover:bg-[#FFF1E6] border border-[#F3D8C8] px-4 py-2 text-sm font-medium text-[#2D1E17]"
                >
                  <Play className="w-4 h-4" /> Resume
                </button>
              ) : (
                <button
                  type="button"
                  disabled={status !== 'recording'}
                  onClick={onPause}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#FFFDFB] hover:bg-[#FFF1E6] border border-[#F3D8C8] disabled:opacity-50 px-4 py-2 text-sm font-medium text-[#2D1E17]"
                >
                  <Pause className="w-4 h-4" /> Pause
                </button>
              )}

              <button
                type="button"
                disabled={status !== 'recording' && status !== 'paused'}
                onClick={onStop}
                className="inline-flex items-center gap-2 rounded-xl bg-[#E2544D] hover:bg-[#CF3F38] disabled:opacity-50 px-4 py-2 text-sm font-semibold text-white shadow-sm"
              >
                <Square className="w-4 h-4 fill-current" /> Stop &amp; Generate Notes
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
