import { AlertCircle, Globe, Mic, Monitor, Play, ShieldCheck, Sparkles } from 'lucide-react';
import type { AudioSourceMode } from '../../audio/types';
import { LANGUAGE_OPTIONS, type MeetingLanguage } from '../../shared/protocol';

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
}: LandingSetupViewProps) {
  const supportsDisplayMedia =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');

  return (
    <div className="min-h-screen flex flex-col justify-center px-4 py-10">
      <div className="w-full max-w-2xl mx-auto space-y-6">
        <header className="space-y-3 text-center sm:text-left">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/25 text-indigo-300 text-xs font-medium">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Vinxa Web · Meeting Intelligence</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-slate-50">
            Every meeting should produce something actionable.
          </h1>
          <p className="text-sm sm:text-base text-slate-400 leading-relaxed">
            Capture live conversations in your browser, transcribe speech in real time, identify
            speakers, and generate evidence-linked decisions and action items.
          </p>
        </header>

        <section className="rounded-2xl bg-[#111827] border border-slate-800 shadow-2xl shadow-black/40 p-6 space-y-6">
          <div className="space-y-2">
            <label htmlFor="meeting-title" className="block text-xs font-medium uppercase tracking-wider text-slate-400">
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
              className="w-full rounded-xl bg-slate-950/70 border border-slate-800 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/60 focus:border-indigo-500/60"
            />
          </div>

          <div className="space-y-2.5">
            <span className="block text-xs font-medium uppercase tracking-wider text-slate-400">
              Audio Source
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button
                type="button"
                disabled={isStarting}
                onClick={() => onSourceChange('microphone')}
                className={`text-left rounded-xl p-4 border transition-all ${
                  source === 'microphone'
                    ? 'bg-indigo-500/10 border-indigo-500/60 ring-1 ring-indigo-500/40'
                    : 'bg-slate-950/40 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2.5 font-medium text-sm text-slate-100">
                  <Mic className={`w-4 h-4 ${source === 'microphone' ? 'text-indigo-400' : 'text-slate-400'}`} />
                  <span>Microphone</span>
                </div>
                <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                  Capture in-room discussions or your voice directly from your mic.
                </p>
              </button>

              <button
                type="button"
                disabled={isStarting}
                onClick={() => onSourceChange('tab')}
                className={`text-left rounded-xl p-4 border transition-all ${
                  source === 'tab'
                    ? 'bg-indigo-500/10 border-indigo-500/60 ring-1 ring-indigo-500/40'
                    : 'bg-slate-950/40 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2.5 font-medium text-sm text-slate-100">
                  <Monitor className={`w-4 h-4 ${source === 'tab' ? 'text-indigo-400' : 'text-slate-400'}`} />
                  <span>Browser Tab</span>
                </div>
                <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                  Capture remote call audio from a tab. Check{' '}
                  <strong className="text-slate-200 font-medium">“Share tab audio”</strong>.
                </p>
              </button>

              <button
                type="button"
                disabled={isStarting}
                onClick={() => onSourceChange('combined')}
                className={`text-left rounded-xl p-4 border transition-all ${
                  source === 'combined'
                    ? 'bg-indigo-500/10 border-indigo-500/60 ring-1 ring-indigo-500/40'
                    : 'bg-slate-950/40 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2 font-medium text-sm text-slate-100">
                  <Mic className={`w-3.5 h-3.5 ${source === 'combined' ? 'text-indigo-400' : 'text-slate-400'}`} />
                  <span className="text-slate-500 text-xs">+</span>
                  <Monitor className={`w-3.5 h-3.5 ${source === 'combined' ? 'text-indigo-400' : 'text-slate-400'}`} />
                  <span>Mic + Tab</span>
                </div>
                <p className="mt-1.5 text-xs text-slate-400 leading-relaxed">
                  Best for Google Meet, Zoom, or Teams web calls. Check{' '}
                  <strong className="text-slate-200 font-medium">“Share tab audio”</strong> and use headphones to prevent echo.
                </p>
              </button>
            </div>
            {(source === 'tab' || source === 'combined') && !supportsDisplayMedia && (
              <p className="text-xs text-amber-300">
                Tab capture requires a desktop browser supporting <code>getDisplayMedia</code> (Chrome or Edge recommended).
              </p>
            )}
          </div>

          <div className="space-y-2">
            <label htmlFor="meeting-language" className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-slate-400">
              <Globe className="w-3.5 h-3.5 text-slate-400" />
              <span>Meeting Language</span>
            </label>
            <select
              id="meeting-language"
              value={language}
              disabled={isStarting}
              onChange={(e) => onLanguageChange(e.target.value as MeetingLanguage)}
              className="w-full rounded-xl bg-slate-950/70 border border-slate-800 px-3.5 py-2.5 text-sm text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500/60 focus:border-indigo-500/60"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl bg-slate-950/60 border border-slate-800/80 px-3.5 py-3 text-xs text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              <strong className="text-slate-200 font-medium">Recording notice:</strong> Please inform
              participants before recording. Temporary audio is deleted automatically once final
              speaker transcription succeeds.
            </span>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-3 text-xs sm:text-sm text-rose-200"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <button
            type="button"
            disabled={isStarting}
            onClick={onStart}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-500/20 transition-colors"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>{isStarting ? 'Requesting permission…' : 'Start Meeting Recording'}</span>
          </button>
        </section>
      </div>
    </div>
  );
}
