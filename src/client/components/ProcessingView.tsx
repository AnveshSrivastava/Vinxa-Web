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
    <div className="min-h-screen flex items-center justify-center px-4 py-10 bg-[#FFF8F3]">
      <div className="w-full max-w-lg rounded-2xl bg-[#FFFDFB] border border-[#F3D8C8] p-7 space-y-6 shadow-xl shadow-[#E8C5B0]/25">
        {isProcessing ? (
          <>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#FFE5D4] border border-[#F3D8C8] flex items-center justify-center">
                <Loader2 className="w-5 h-5 text-[#E56B45] animate-spin" />
              </div>
              <div>
                <h1 className="text-lg font-semibold text-[#2D1E17]">Processing Meeting</h1>
                <p className="text-xs text-[#7A6256]">{title}</p>
              </div>
            </div>

            <div className="space-y-3 text-sm">
              <div className="flex items-center gap-2.5 text-[#2D1E17]">
                <CheckCircle2 className="w-4 h-4 text-[#25855A] shrink-0" />
                <span>Audio captured &amp; uploaded</span>
              </div>
              <div className="flex items-center gap-2.5 text-[#2D1E17]">
                <Loader2 className="w-4 h-4 text-[#E56B45] animate-spin shrink-0" />
                <span>{stepLabel}</span>
              </div>
              <p className="text-xs text-[#7A6256] pl-6.5">
                Running speaker diarization, timestamping, and evidence-verified extraction.
              </p>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#FFF0DC] border border-[#F7D3A1] flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-[#C26A1B]" />
              </div>
              <div className="space-y-1">
                <h1 className="text-lg font-semibold text-[#2D1E17]">Processing Incomplete</h1>
                <p className="text-xs text-[#7A6256]">{title}</p>
              </div>
            </div>

            <div className="rounded-xl bg-[#FCE8E6] border border-[#F5C2BE] p-3.5 text-xs sm:text-sm text-[#A8322D]">
              {errorMsg ?? meeting?.processingError ?? 'Meeting processing encountered an error.'}
            </div>

            <div className="flex flex-wrap gap-2.5">
              {meeting?.canRetry && (
                <button
                  type="button"
                  onClick={onRetryEnrichment}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#F4845F] hover:bg-[#E56B45] px-4 py-2 text-sm font-medium text-white shadow-sm shadow-[#F4845F]/25"
                >
                  <RotateCw className="w-4 h-4" /> Retry Enrichment
                </button>
              )}
              {hasTranscript && (
                <button
                  type="button"
                  onClick={onViewPartialReport}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#FFF1E6] hover:bg-[#FFE5D4] border border-[#F3D8C8] px-4 py-2 text-sm font-medium text-[#2D1E17]"
                >
                  <span>View Available Transcript</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onNewMeeting}
                className="inline-flex items-center gap-2 rounded-xl bg-[#FFFDFB] hover:bg-[#FFF1E6] border border-[#F3D8C8] px-4 py-2 text-sm text-[#7A6256]"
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
