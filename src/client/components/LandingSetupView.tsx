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
      </div>
    </div>
  );
}
