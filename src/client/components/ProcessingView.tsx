import { AlertTriangle, CheckCircle2, Loader2, RotateCw, ArrowRight, Plus } from 'lucide-react';
import type { MeetingDto } from '../../shared/protocol';

interface ProcessingViewProps {
  title: string;
  isProcessing: boolean;
  stepLabel: string;
  errorMsg: string | null;
  meeting: MeetingDto | null;
  onRetryEnrichment: () => void;
  onViewPartialReport: () => void;
  onNewMeeting: () => void;
}

export function ProcessingView({
  title,
  isProcessing,
  stepLabel,
  errorMsg,
  meeting,
  onRetryEnrichment,
  onViewPartialReport,
  onNewMeeting,
}: ProcessingViewProps) {
  const hasTranscript = Boolean(meeting && meeting.transcript.length > 0);

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg rounded-2xl bg-[#111827] border border-slate-800 p-7 space-y-6 shadow-2xl shadow-black/40">
        {isProcessing ? (
          <>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center">
                <Loader2 className="w-5 h-5 text-indigo-400 animate-spin" />
              </div>
              <div>
                <h1 className="text-lg font-semibold text-slate-100">Processing Meeting</h1>
                <p className="text-xs text-slate-400">{title}</p>
              </div>
            </div>

            <div className="space-y-3 text-sm">
              <div className="flex items-center gap-2.5 text-slate-200">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Audio captured &amp; uploaded</span>
              </div>
              <div className="flex items-center gap-2.5 text-slate-200">
                <Loader2 className="w-4 h-4 text-indigo-400 animate-spin shrink-0" />
                <span>{stepLabel}</span>
              </div>
              <p className="text-xs text-slate-400 pl-6.5">
                Running speaker diarization, timestamping, and evidence-verified extraction.
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-amber-400" />
              </div>
              <div className="space-y-1">
                <h1 className="text-lg font-semibold text-slate-100">Processing Incomplete</h1>
                <p className="text-xs text-slate-400">{title}</p>
              </div>
            </div>

            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs sm:text-sm text-rose-200">
              {errorMsg ?? meeting?.processingError ?? 'Meeting processing encountered an error.'}
            </div>

            <div className="flex flex-wrap gap-2.5">
              {meeting?.canRetry && (
                <button
                  type="button"
                  onClick={onRetryEnrichment}
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 px-4 py-2 text-sm font-medium text-white"
                >
                  <RotateCw className="w-4 h-4" /> Retry Enrichment
                </button>
              )}
              {hasTranscript && (
                <button
                  type="button"
                  onClick={onViewPartialReport}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-4 py-2 text-sm font-medium text-slate-100"
                >
                  <span>View Available Transcript</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onNewMeeting}
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 px-4 py-2 text-sm text-slate-300"
              >
                <Plus className="w-4 h-4" /> New Meeting
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
