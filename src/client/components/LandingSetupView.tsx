import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Globe,
  MessageSquareText,
  Mic,
  Monitor,
  Play,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { AudioSourceMode } from '../../audio/types';
import {
  LANGUAGE_OPTIONS,
  type CrossMeetingAskResponse,
  type MeetingLanguage,
} from '../../shared/protocol';
import type { RecentMeetingEntry } from '../recentMeetings';

interface LandingSetupViewProps {
  title: string;
  onTitleChange: (next: string) => void;
  source: AudioSourceMode;
  onSourceChange: (next: AudioSourceMode) => void;
  language: MeetingLanguage;
  onLanguageChange: (next: MeetingLanguage) => void;
  isStarting: boolean;
  errorMsg: string | null;
  onStart: () => void;
  recentMeetings?: readonly RecentMeetingEntry[];
  onOpenRecentMeeting?: (meetingId: string, segmentId?: string) => void;
  onClearRecentMeetings?: () => void;
}

export function LandingSetupView({
  title,
  onTitleChange,
  source,
  onSourceChange,
  language,
  onLanguageChange,
  isStarting,
  errorMsg,
  onStart,
  recentMeetings = [],
  onOpenRecentMeeting,
  onClearRecentMeetings,
}: LandingSetupViewProps) {
  const [question, setQuestion] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    recentMeetings.map((m) => m.id)
  );
  const [asking, setAsking] = useState(false);
  const [qaError, setQaError] = useState<string | null>(null);
  const [qaResult, setQaResult] = useState<CrossMeetingAskResponse | null>(null);

  useEffect(() => {
    setSelectedIds(recentMeetings.map((m) => m.id));
  }, [recentMeetings]);

  function toggleMeetingScope(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function handleAskSubmit() {
    const trimmed = question.trim();
    if (trimmed.length < 2 || selectedIds.length === 0) return;

    setAsking(true);
    setQaError(null);
    try {
      const res = await fetch('/api/meetings/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: trimmed,
          meetingIds: selectedIds.slice(0, 20),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as CrossMeetingAskResponse & {
        error?: string;
      };
      if (!res.ok) {
        setQaError(body.error ?? `Q&A failed (${res.status}).`);
        return;
      }
      setQaResult(body);
    } catch (err) {
      setQaError(err instanceof Error ? err.message : 'Cross-meeting query failed.');
    } finally {
      setAsking(false);
    }
  }
  const supportsDisplayMedia =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');

  return (
    <div className="min-h-screen flex flex-col justify-center px-4 py-10 bg-[#FFF8F3]">
      <div className="w-full max-w-2xl mx-auto space-y-6">
        <header className="space-y-3 text-center sm:text-left">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FFE5D4] border border-[#F3D8C8] text-[#B84A2B] text-xs font-medium">
            <Sparkles className="w-3.5 h-3.5 text-[#E56B45]" />
            <span>Vinxa Web · Meeting Intelligence</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-[#2D1E17]">
            Every meeting should produce something actionable.
          </h1>
          <p className="text-sm sm:text-base text-[#7A6256] leading-relaxed">
            Capture live conversations in your browser, transcribe speech in real time, identify
            speakers, and generate evidence-linked decisions and action items.
          </p>
        </header>

        <section className="rounded-2xl bg-[#FFFDFB] border border-[#F3D8C8] shadow-xl shadow-[#E8C5B0]/25 p-6 space-y-6">
          <div className="space-y-2">
            <label htmlFor="meeting-title" className="block text-xs font-medium uppercase tracking-wider text-[#7A6256]">
              Meeting Title
            </label>
            <input
              id="meeting-title"
              type="text"
              value={title}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder="e.g. Q1 Product & Architecture Sync"
              maxLength={160}
              disabled={isStarting}
              className="w-full rounded-xl bg-[#FFF1E6]/70 border border-[#F3D8C8] px-3.5 py-2.5 text-sm text-[#2D1E17] placeholder:text-[#9C8174] focus:outline-none focus:ring-2 focus:ring-[#F4845F]/40 focus:border-[#F4845F]"
            />
          </div>

          <div className="space-y-2.5">
            <span className="block text-xs font-medium uppercase tracking-wider text-[#7A6256]">
              Audio Source
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                disabled={isStarting}
                onClick={() => onSourceChange('microphone')}
                className={`text-left rounded-xl p-4 border transition-all ${
                  source === 'microphone'
                    ? 'bg-[#FFF1E6] border-[#F4845F] ring-1 ring-[#F4845F]/40'
                    : 'bg-[#FFFDFB] border-[#F3D8C8] hover:bg-[#FFF1E6]/50 hover:border-[#E5B89E]'
                }`}
              >
                <div className="flex items-center gap-2.5 font-medium text-sm text-[#2D1E17]">
                  <Mic className={`w-4 h-4 ${source === 'microphone' ? 'text-[#E56B45]' : 'text-[#7A6256]'}`} />
                  <span>Microphone</span>
                </div>
                <p className="mt-1.5 text-xs text-[#7A6256] leading-relaxed">
                  Capture in-room discussions or your voice directly from your mic.
                </p>
              </button>

              <button
                type="button"
                disabled={isStarting}
                onClick={() => onSourceChange('tab')}
                className={`text-left rounded-xl p-4 border transition-all ${
                  source === 'tab'
                    ? 'bg-[#FFF1E6] border-[#F4845F] ring-1 ring-[#F4845F]/40'
                    : 'bg-[#FFFDFB] border-[#F3D8C8] hover:bg-[#FFF1E6]/50 hover:border-[#E5B89E]'
                }`}
              >
                <div className="flex items-center gap-2.5 font-medium text-sm text-[#2D1E17]">
                  <Monitor className={`w-4 h-4 ${source === 'tab' ? 'text-[#E56B45]' : 'text-[#7A6256]'}`} />
                  <span>Browser Tab</span>
                </div>
                <p className="mt-1.5 text-xs text-[#7A6256] leading-relaxed">
                  Capture remote call audio from a tab. Check{' '}
                  <strong className="text-[#2D1E17] font-medium">“Share tab audio”</strong>.
                </p>
              </button>

              <button
                type="button"
                disabled={isStarting}
                onClick={() => onSourceChange('combined')}
                className={`text-left rounded-xl p-4 border transition-all ${
                  source === 'combined'
                    ? 'bg-[#FFF1E6] border-[#F4845F] ring-1 ring-[#F4845F]/40'
                    : 'bg-[#FFFDFB] border-[#F3D8C8] hover:bg-[#FFF1E6]/50 hover:border-[#E5B89E]'
                }`}
              >
                <div className="flex items-center gap-2 font-medium text-sm text-[#2D1E17]">
                  <Mic className={`w-3.5 h-3.5 ${source === 'combined' ? 'text-[#E56B45]' : 'text-[#7A6256]'}`} />
                  <span className="text-[#9C8174] text-xs">+</span>
                  <Monitor className={`w-3.5 h-3.5 ${source === 'combined' ? 'text-[#E56B45]' : 'text-[#7A6256]'}`} />
                  <span>Mic + Tab</span>
                </div>
                <p className="mt-1.5 text-xs text-[#7A6256] leading-relaxed">
                  Best for Google Meet, Zoom, or Teams web calls. Check{' '}
                  <strong className="text-[#2D1E17] font-medium">“Share tab audio”</strong> and use headphones to prevent echo.
                </p>
              </button>
            </div>
            {(source === 'tab' || source === 'combined') && !supportsDisplayMedia && (
              <p className="text-xs text-[#9A4E12]">
                Tab capture requires a desktop browser supporting <code>getDisplayMedia</code> (Chrome or Edge recommended).
              </p>
            )}
          </div>

          <div className="space-y-2">
            <label htmlFor="meeting-language" className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-[#7A6256]">
              <Globe className="w-3.5 h-3.5 text-[#7A6256]" />
              <span>Meeting Language</span>
            </label>
            <select
              id="meeting-language"
              value={language}
              disabled={isStarting}
              onChange={(e) => onLanguageChange(e.target.value as MeetingLanguage)}
              className="w-full rounded-xl bg-[#FFF1E6]/70 border border-[#F3D8C8] px-3.5 py-2.5 text-sm text-[#2D1E17] focus:outline-none focus:ring-2 focus:ring-[#F4845F]/40 focus:border-[#F4845F]"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl bg-[#FFF1E6]/80 border border-[#F3D8C8] px-3.5 py-3 text-xs text-[#7A6256]">
            <ShieldCheck className="w-4 h-4 text-[#25855A] shrink-0 mt-0.5" />
            <span>
              <strong className="text-[#2D1E17] font-medium">Recording notice:</strong> Please inform
              participants before recording. Temporary audio is deleted automatically once final
              speaker transcription succeeds.
            </span>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl bg-[#FCE8E6] border border-[#F5C2BE] px-3.5 py-3 text-xs sm:text-sm text-[#A8322D]"
            >
              <AlertCircle className="w-4 h-4 text-[#D1433E] shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="button"
            disabled={isStarting}
            onClick={onStart}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#F4845F] hover:bg-[#E56B45] disabled:opacity-50 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-[#F4845F]/25 transition-colors"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>{isStarting ? 'Requesting permission…' : 'Start Meeting Recording'}</span>
          </button>
        </section>

        {recentMeetings.length > 0 && (
          <section
            aria-label="Ask My Meetings"
            className="rounded-2xl bg-[#FFFDFB] border border-[#F3D8C8] shadow-xl shadow-[#E8C5B0]/20 p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-[#FFE5D4] border border-[#F3D8C8] flex items-center justify-center">
                  <MessageSquareText className="w-4 h-4 text-[#E56B45]" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-[#2D1E17]">Ask My Meetings</h2>
                  <p className="text-xs text-[#7A6256]">
                    Search only meetings saved in this browser ({recentMeetings.length})
                  </p>
                </div>
              </div>
              {onClearRecentMeetings && (
                <button
                  type="button"
                  onClick={() => {
                    setQaResult(null);
                    setQaError(null);
                    onClearRecentMeetings();
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs text-[#7A6256] hover:text-[#A8322D] hover:bg-[#FCE8E6]/70 border border-transparent hover:border-[#F5C2BE] transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear local list
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {recentMeetings.map((m) => {
                const included = selectedIds.includes(m.id);
                return (
                  <div
                    key={m.id}
                    className={`inline-flex items-center rounded-lg border text-xs transition-colors ${
                      included
                        ? 'bg-[#FFF1E6] border-[#F4845F]/60 text-[#2D1E17]'
                        : 'bg-[#FFFDFB] border-[#F3D8C8] text-[#9C8174]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleMeetingScope(m.id)}
                      title={included ? 'Exclude from Q&A scope' : 'Include in Q&A scope'}
                      className="px-2.5 py-1 font-medium"
                    >
                      {included ? '✓ ' : ''}
                      {m.title}
                    </button>
                    {onOpenRecentMeeting && (
                      <button
                        type="button"
                        onClick={() => onOpenRecentMeeting(m.id)}
                        title={`Open ${m.title}`}
                        aria-label={`Open ${m.title}`}
                        className="pr-2 pl-1 py-1 text-[#7A6256] hover:text-[#E56B45]"
                      >
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAskSubmit();
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="text"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="e.g. What did we decide on pricing?"
                aria-label="Cross-meeting question"
                maxLength={500}
                disabled={asking}
                className="flex-1 rounded-xl bg-[#FFF1E6]/70 border border-[#F3D8C8] px-3.5 py-2 text-sm text-[#2D1E17] placeholder:text-[#9C8174] focus:outline-none focus:ring-2 focus:ring-[#F4845F]/40 focus:border-[#F4845F]"
              />
              <button
                type="submit"
                disabled={asking || question.trim().length < 2 || selectedIds.length === 0}
                className="inline-flex items-center justify-center rounded-xl bg-[#F4845F] hover:bg-[#E56B45] disabled:opacity-50 px-4 py-2 text-sm font-semibold text-white shadow-sm shadow-[#F4845F]/25 transition-colors shrink-0"
              >
                {asking ? 'Searching…' : 'Ask'}
              </button>
            </form>

            {qaError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl bg-[#FCE8E6] border border-[#F5C2BE] px-3.5 py-2.5 text-xs text-[#A8322D]"
              >
                <AlertCircle className="w-4 h-4 text-[#D1433E] shrink-0 mt-0.5" />
                <span>{qaError}</span>
              </div>
            )}

            {qaResult && (
              <div className="rounded-xl bg-[#FFF1E6]/75 border border-[#F3D8C8] p-4 space-y-3">
                <div className="flex items-center justify-between text-[11px] text-[#7A6256]">
                  <span>
                    Answered across {qaResult.searchedMeetingCount}{' '}
                    {qaResult.searchedMeetingCount === 1 ? 'meeting' : 'meetings'}
                  </span>
                  <span className="font-mono">{qaResult.modelUsed}</span>
                </div>
                <p className="text-sm text-[#2D1E17] leading-relaxed">{qaResult.answer}</p>

                {qaResult.citations.length > 0 && (
                  <div className="pt-2 border-t border-[#F3D8C8] space-y-2">
                    <span className="block text-[11px] font-medium uppercase tracking-wider text-[#7A6256]">
                      Citations
                    </span>
                    <div className="flex flex-col gap-1.5">
                      {qaResult.citations.map((c) => (
                        <div
                          key={`${c.meetingId}-${c.segmentId}`}
                          className="flex flex-wrap items-baseline gap-2 text-xs"
                        >
                          <button
                            type="button"
                            onClick={() => onOpenRecentMeeting?.(c.meetingId, c.segmentId)}
                            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-medium bg-[#FFE5D4] hover:bg-[#FFD6BC] border border-[#F5BFA3] text-[#B84A2B] transition-colors shrink-0"
                          >
                            <span>
                              [{c.meetingTitle} · {c.segmentId}]
                            </span>
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                          <span className="text-[#7A6256] italic">“{c.quote}”</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
