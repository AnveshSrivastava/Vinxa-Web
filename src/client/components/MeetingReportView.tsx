import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Calendar,
  Check,
  CheckCheck,
  CheckCircle2,
  Circle,
  Copy,
  ExternalLink,
  GitMerge,
  Globe,
  HelpCircle,
  Lock,
  Mic,
  Monitor,
  Pencil,
  Plus,
  RotateCw,
  Send,
  Share2,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  findNearestSegmentId,
  getLanguageLabel,
  type AudioSourceMode,
  type DecisionCategory,
  type MeetingActionItem,
  type MeetingBookmark,
  type MeetingLanguage,
  type MeetingNotes,
  type MeetingStatus,
  type Speaker,
  type TaskPackPayload,
  type TranscriptSegment,
  type WebhookExportFormat,
} from '../../shared/protocol';
import { formatDuration, formatTimestamp, getSpeakerBadgeClass } from '../format';

export interface ReportData {
  title: string;
  source: AudioSourceMode;
  language?: MeetingLanguage;
  bookmarks?: MeetingBookmark[];
  status: MeetingStatus;
  startedAt: number;
  durationMs: number;
  speakers: Speaker[];
  transcript: TranscriptSegment[];
  notes: MeetingNotes | null;
  processingError?: string | null;
  canRetry?: boolean;
  canAnalyze?: boolean;
}

export interface ActionItemPatch {
  status?: 'pending' | 'completed';
  assignee?: string | null;
  confirmDone?: boolean;
}

interface MeetingReportViewProps {
  report: ReportData;
  readOnly: boolean;
  sharePath?: string | null;
  isBusy?: boolean;
  noticeMsg?: string | null;
  onSaveTitle?: (nextTitle: string) => Promise<void>;
  onUpdateActionItem?: (itemId: string, patch: ActionItemPatch) => Promise<void>;
  onMergeTasks?: (
    actionItems: MeetingActionItem[]
  ) => Promise<{ mergedCount: number; skippedCount: number } | null>;
  onExportWebhook?: (
    webhookUrl: string,
    format: WebhookExportFormat
  ) => Promise<{ ok: boolean; message: string }>;
  onReanalyze?: () => Promise<void>;
  onRetryEnrichment?: () => Promise<void>;
  onGenerateShare?: () => Promise<void>;
  onNewMeeting?: () => void;
}

const DECISION_CATEGORY_STYLES: Record<
  DecisionCategory,
  { label: string; className: string }
> = {
  agreement: {
    label: 'Agreement',
    className: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  commitment: {
    label: 'Commitment',
    className: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  },
  poll_result: {
    label: 'Poll Result',
    className: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  },
  deviation: {
    label: 'Deviation',
    className: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
};

function DecisionCategoryBadge({ category }: { category?: DecisionCategory }) {
  const meta = DECISION_CATEGORY_STYLES[category ?? 'agreement'];
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

function VerificationBadge({ verified }: { verified: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${
        verified
          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
          : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
      }`}
    >
      {verified ? 'Verified' : 'Unverified'}
    </span>
  );
}

function EvidenceButtons({
  segmentIds,
  onJump,
}: {
  segmentIds: readonly string[];
  onJump: (segmentId: string) => void;
}) {
  if (segmentIds.length === 0) {
    return <span className="text-[11px] text-rose-300/90">No transcript evidence cited</span>;
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[11px] text-slate-500">Evidence:</span>
      {segmentIds.map((segId) => (
        <button
          key={segId}
          type="button"
          onClick={() => onJump(segId)}
          title={`Jump to transcript segment ${segId}`}
          className="px-2 py-0.5 rounded-md font-mono text-[11px] bg-slate-800 hover:bg-indigo-500/25 border border-slate-700 hover:border-indigo-400/60 text-indigo-300 transition-colors"
        >
          {segId}
        </button>
      ))}
    </div>
  );
}

interface ActionItemCardProps {
  item: MeetingActionItem;
  readOnly: boolean;
  speakers: Speaker[];
  isAssigning: boolean;
  onStartAssign: () => void;
  onCancelAssign: () => void;
  onUpdateActionItem?: (itemId: string, patch: ActionItemPatch) => Promise<void>;
  onJump: (segmentId: string) => void;
}

function ActionItemCard({
  item,
  readOnly,
  speakers,
  isAssigning,
  onStartAssign,
  onCancelAssign,
  onUpdateActionItem,
  onJump,
}: ActionItemCardProps) {
  const [assigneeDraft, setAssigneeDraft] = useState(item.assignee ?? '');
  const completed = item.status === 'completed';

  useEffect(() => {
    setAssigneeDraft(item.assignee ?? '');
  }, [item.assignee, isAssigning]);

  const speakerSuggestions = Array.from(
    new Set(speakers.map((s) => s.label.trim()).filter(Boolean))
  );

  async function saveAssignee(nextAssignee: string | null) {
    if (!onUpdateActionItem) return;
    await onUpdateActionItem(item.id, { assignee: nextAssignee });
    onCancelAssign();
  }

  return (
    <article className="rounded-xl bg-slate-950/60 border border-slate-800/90 p-4 space-y-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          {!readOnly && onUpdateActionItem ? (
            <button
              type="button"
              onClick={() =>
                void onUpdateActionItem(item.id, {
                  status: completed ? 'pending' : 'completed',
                })
              }
              aria-label={`Mark "${item.task}" as ${completed ? 'pending' : 'completed'}`}
              className="mt-0.5 text-slate-400 hover:text-emerald-400 shrink-0"
            >
              {completed ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              ) : (
                <Circle className="w-4 h-4" />
              )}
            </button>
          ) : (
            <span className="mt-0.5 shrink-0">
              {completed ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              ) : (
                <Circle className="w-4 h-4 text-slate-500" />
              )}
            </span>
          )}
          <p
            className={`text-sm font-medium ${
              completed ? 'line-through text-slate-500' : 'text-slate-100'
            }`}
          >
            {item.task}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
          {item.confirmedAt ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border bg-emerald-500/15 text-emerald-300 border-emerald-500/30">
              <CheckCheck className="w-3 h-3" />
              Confirmed
            </span>
          ) : (
            !readOnly &&
            onUpdateActionItem && (
              <button
                type="button"
                onClick={() => void onUpdateActionItem(item.id, { confirmDone: true })}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border border-slate-700 bg-slate-900 hover:bg-emerald-500/15 hover:text-emerald-300 hover:border-emerald-500/40 text-slate-300 transition-colors"
              >
                <Check className="w-3 h-3" />
                Confirm Done
              </button>
            )
          )}
          <VerificationBadge verified={item.verified} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400 pl-6">
        {!readOnly && onUpdateActionItem ? (
          <button
            type="button"
            onClick={() => (isAssigning ? onCancelAssign() : onStartAssign())}
            aria-label={`Assign owner for "${item.task}"`}
            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700/80 transition-colors"
          >
            <User className="w-3.5 h-3.5 text-slate-400" />
            {item.assignee ? (
              <span className="text-slate-200">{item.assignee}</span>
            ) : (
              <span className="italic text-slate-400">Unassigned</span>
            )}
            <Pencil className="w-2.5 h-2.5 text-slate-500" />
          </button>
        ) : (
          <span className="inline-flex items-center gap-1">
            <User className="w-3.5 h-3.5 text-slate-500" />
            {item.assignee ? (
              <span className="text-slate-200">{item.assignee}</span>
            ) : (
              <span className="italic text-slate-500">Unassigned</span>
            )}
          </span>
        )}

        <span className="inline-flex items-center gap-1">
          <Calendar className="w-3.5 h-3.5 text-slate-500" />
          {item.deadline ? (
            <span className="text-slate-200">{item.deadline}</span>
          ) : (
            <span className="italic text-slate-500">No deadline</span>
          )}
        </span>
      </div>

      {isAssigning && !readOnly && onUpdateActionItem && (
        <div className="ml-6 rounded-lg bg-slate-900 border border-slate-700 p-3 space-y-2.5">
          {speakerSuggestions.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-400 mr-1">Quick assign:</span>
              {speakerSuggestions.map((label) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => void saveAssignee(label)}
                  className="px-2 py-0.5 rounded-md text-[11px] bg-slate-800 hover:bg-indigo-500/25 border border-slate-700 hover:border-indigo-400/50 text-slate-200 transition-colors"
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={assigneeDraft}
              onChange={(e) => setAssigneeDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void saveAssignee(assigneeDraft.trim() || null);
                } else if (e.key === 'Escape') {
                  onCancelAssign();
                }
              }}
              placeholder="Owner name..."
              aria-label="Custom owner name"
              className="flex-1 min-w-[140px] rounded-md bg-slate-950 border border-slate-700 px-2.5 py-1 text-xs text-slate-100 focus:outline-none focus:border-indigo-400"
            />
            <button
              type="button"
              onClick={() => void saveAssignee(assigneeDraft.trim() || null)}
              className="px-2.5 py-1 rounded-md text-xs font-medium bg-indigo-500 hover:bg-indigo-400 text-white"
            >
              Save
            </button>
            {item.assignee && (
              <button
                type="button"
                onClick={() => void saveAssignee(null)}
                className="px-2 py-1 rounded-md text-xs text-slate-300 bg-slate-800 hover:bg-slate-700"
              >
                Unassign
              </button>
            )}
            <button
              type="button"
              onClick={onCancelAssign}
              className="px-2 py-1 rounded-md text-xs text-slate-400 hover:text-slate-200"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="pl-6">
        <EvidenceButtons segmentIds={item.evidenceSegmentIds} onJump={onJump} />
      </div>
    </article>
  );
}

export function MeetingReportView({
  report,
  readOnly,
  sharePath,
  isBusy = false,
  noticeMsg,
  onSaveTitle,
  onUpdateActionItem,
  onMergeTasks,
  onExportWebhook,
  onReanalyze,
  onRetryEnrichment,
  onGenerateShare,
  onNewMeeting,
}: MeetingReportViewProps) {
  const segmentRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const highlightTimerRef = useRef<number | null>(null);

  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(report.title);
  const [copiedShare, setCopiedShare] = useState(false);
  const [taskViewMode, setTaskViewMode] = useState<'all' | 'by_owner'>('all');
  const [assigningItemId, setAssigningItemId] = useState<string | null>(null);
  const [copiedTaskPack, setCopiedTaskPack] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeJsonDraft, setMergeJsonDraft] = useState('');
  const [mergeFeedback, setMergeFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [mergeSubmitting, setMergeSubmitting] = useState(false);
  const [webhookOpen, setWebhookOpen] = useState(false);
  const [webhookUrlDraft, setWebhookUrlDraft] = useState('');
  const [webhookFormat, setWebhookFormat] = useState<WebhookExportFormat>('generic');
  const [webhookFeedback, setWebhookFeedback] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const [webhookSubmitting, setWebhookSubmitting] = useState(false);

  useEffect(() => {
    setTitleDraft(report.title);
  }, [report.title]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  function jumpToSegment(segmentId: string) {
    const el = segmentRefs.current[segmentId];
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedId(segmentId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedId(null);
    }, 2500);
  }

  async function submitTitleEdit() {
    const cleaned = titleDraft.trim();
    if (!cleaned || !onSaveTitle) {
      setEditingTitle(false);
      setTitleDraft(report.title);
      return;
    }
    await onSaveTitle(cleaned);
    setEditingTitle(false);
  }

  async function handleCopyShare() {
    if (!sharePath) return;
    const fullUrl = `${window.location.origin}${sharePath}`;
    await navigator.clipboard?.writeText(fullUrl).catch(() => {});
    setCopiedShare(true);
    window.setTimeout(() => setCopiedShare(false), 2000);
  }

  const notes = report.notes;

  return (
    <div className="min-h-screen px-4 py-6 sm:py-8">
      <div className="w-full max-w-6xl mx-auto space-y-6">
        <header className="rounded-2xl bg-[#111827] border border-slate-800 p-5 sm:p-6 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
            <div className="space-y-2 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {readOnly ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-200 font-medium">
                    <Lock className="w-3 h-3 text-indigo-400" />
                    Read-Only Shared Report
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 font-medium">
                    Meeting Report
                  </span>
                )}
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-900 border border-slate-800 text-slate-300">
                  {report.source === 'combined' ? (
                    <>
                      <Mic className="w-3 h-3" />
                      <Monitor className="w-3 h-3" />
                      Mic + Tab
                    </>
                  ) : report.source === 'tab' ? (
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
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-900 border border-slate-800 text-slate-300">
                  <Globe className="w-3 h-3 text-slate-400" />
                  {getLanguageLabel(report.language)}
                </span>
                <span className="text-slate-400">
                  {formatTimestamp(report.startedAt)} · {formatDuration(report.durationMs)}
                </span>
              </div>

              {editingTitle && !readOnly ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitTitleEdit();
                  }}
                  className="flex flex-wrap items-center gap-2"
                >
                  <input
                    type="text"
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    maxLength={160}
                    autoFocus
                    aria-label="Edit meeting title"
                    className="flex-1 min-w-[220px] rounded-lg bg-slate-950 border border-indigo-500/60 px-3 py-1.5 text-lg font-semibold text-slate-100 focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-500 hover:bg-indigo-400 px-3 py-1.5 text-xs font-medium text-white"
                  >
                    <Check className="w-3.5 h-3.5" /> Save
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTitle(false);
                      setTitleDraft(report.title);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs text-slate-300"
                  >
                    <X className="w-3.5 h-3.5" /> Cancel
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-2.5">
                  <h1 className="text-xl sm:text-2xl font-semibold text-slate-50 truncate">
                    {report.title}
                  </h1>
                  {!readOnly && onSaveTitle && (
                    <button
                      type="button"
                      onClick={() => setEditingTitle(true)}
                      title="Edit meeting title"
                      aria-label="Edit meeting title"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {!readOnly && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {report.canRetry && onRetryEnrichment && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onRetryEnrichment()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 px-3.5 py-2 text-xs font-medium text-amber-200 disabled:opacity-50"
                  >
                    <RotateCw className="w-3.5 h-3.5" /> Retry Enrichment
                  </button>
                )}
                {report.canAnalyze && onReanalyze && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onReanalyze()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 disabled:opacity-50"
                  >
                    <RotateCw className={`w-3.5 h-3.5 ${isBusy ? 'animate-spin' : ''}`} />
                    {isBusy ? 'Analyzing…' : 'Re-run Analysis'}
                  </button>
                )}
                {onGenerateShare && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void onGenerateShare()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-500 hover:bg-indigo-400 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    {sharePath ? 'Shared Link Active' : 'Generate Share Link'}
                  </button>
                )}
                {onNewMeeting && (
                  <button
                    type="button"
                    onClick={onNewMeeting}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 px-3.5 py-2 text-xs font-medium text-slate-300"
                  >
                    <Plus className="w-3.5 h-3.5" /> New Meeting
                  </button>
                )}
              </div>
            )}
          </div>

          {readOnly && (
            <div
              role="note"
              className="rounded-xl bg-slate-950/60 border border-slate-800 px-4 py-2.5 text-xs text-slate-400"
            >
              Public read-only view: anyone possessing this link can read these meeting notes, but cannot modify or delete meeting data.
            </div>
          )}

          {!readOnly && sharePath && (
            <div
              role="note"
              className="rounded-xl bg-indigo-500/10 border border-indigo-500/30 p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
            >
              <div className="space-y-0.5 min-w-0">
                <p className="text-xs font-medium text-indigo-200">
                  Anyone with this link can view this report in read-only mode.
                </p>
                <p className="font-mono text-xs text-slate-300 truncate">
                  {window.location.origin}
                  {sharePath}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopyShare()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-100"
                >
                  {copiedShare ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedShare ? 'Copied' : 'Copy Link'}
                </button>
                <a
                  href={sharePath}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 px-3 py-1.5 text-xs font-medium text-indigo-200"
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Open
                </a>
              </div>
            </div>
          )}

          {(noticeMsg || (!readOnly && report.processingError)) && (
            <div className="flex items-start gap-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <span>{noticeMsg ?? report.processingError}</span>
            </div>
          )}
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-6">
            {!notes ? (
              <section className="rounded-2xl bg-[#111827] border border-slate-800 p-6 space-y-2">
                <h2 className="text-base font-semibold text-slate-100">Meeting Intelligence</h2>
                <p className="text-sm text-slate-400">
                  {readOnly
                    ? 'Structured meeting notes have not been generated for this recording yet.'
                    : 'No intelligence notes generated yet. Click Re-run Analysis above to extract summary, decisions, and action items.'}
                </p>
              </section>
            ) : (
              <>
                <section className="rounded-2xl bg-[#111827] border border-slate-800 p-6 space-y-4">
                  <div className="space-y-2">
                    <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
                      Summary
                    </h2>
                    <p className="text-sm sm:text-[15px] text-slate-200 leading-relaxed">
                      {notes.summary}
                    </p>
                  </div>

                  <div className="pt-4 border-t border-slate-800/80 space-y-2.5">
                    <h3 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
                      Key Discussion Points
                    </h3>
                    {notes.keyPoints.length === 0 ? (
                      <p className="text-sm text-slate-500">No key discussion points extracted.</p>
                    ) : (
                      <ul className="space-y-2 text-sm text-slate-300">
                        {notes.keyPoints.map((kp, i) => (
                          <li key={i} className="flex items-start gap-2.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 mt-2 shrink-0" />
                            <span>{kp}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </section>

                <section className="rounded-2xl bg-[#111827] border border-slate-800 p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
                      Confirmed Decisions ({notes.decisions.length})
                    </h2>
                  </div>

                  {notes.decisions.length === 0 ? (
                    <p className="text-sm text-slate-500">No confirmed decisions were reached.</p>
                  ) : (
                    <div className="space-y-3">
                      {notes.decisions.map((d) => (
                        <article
                          key={d.id}
                          className="rounded-xl bg-slate-950/60 border border-slate-800/90 p-4 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="text-sm font-semibold text-slate-100">{d.title}</h3>
                            <div className="flex items-center gap-1.5">
                              <DecisionCategoryBadge category={d.category} />
                              <VerificationBadge verified={d.verified} />
                            </div>
                          </div>
                          <p className="text-sm text-slate-300 leading-relaxed">{d.description}</p>
                          <EvidenceButtons segmentIds={d.evidenceSegmentIds} onJump={jumpToSegment} />
                        </article>
                      ))}
                    </div>
                  )}
                </section>

                <section className="rounded-2xl bg-[#111827] border border-slate-800 p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
                      Action Items ({notes.actionItems.length})
                    </h2>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex rounded-lg bg-slate-900 border border-slate-800 p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => setTaskViewMode('all')}
                          className={`px-2.5 py-1 rounded-md transition-colors ${
                            taskViewMode === 'all'
                              ? 'bg-indigo-500 text-white font-medium'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          All Tasks
                        </button>
                        <button
                          type="button"
                          onClick={() => setTaskViewMode('by_owner')}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md transition-colors ${
                            taskViewMode === 'by_owner'
                              ? 'bg-indigo-500 text-white font-medium'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          <Users className="w-3 h-3" />
                          By Owner
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={notes.actionItems.length === 0}
                        onClick={() => {
                          const pack: TaskPackPayload = {
                            version: 1,
                            sourceMeetingTitle: report.title,
                            exportedAt: Date.now(),
                            actionItems: notes.actionItems,
                          };
                          void navigator.clipboard.writeText(JSON.stringify(pack, null, 2));
                          setCopiedTaskPack(true);
                          window.setTimeout(() => setCopiedTaskPack(false), 2000);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-200 transition-colors"
                      >
                        {copiedTaskPack ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                            Copied Task Pack
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copy Task Pack
                          </>
                        )}
                      </button>

                      {!readOnly && onMergeTasks && (
                        <button
                          type="button"
                          onClick={() => {
                            setMergeFeedback(null);
                            setMergeOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 transition-colors"
                        >
                          <GitMerge className="w-3.5 h-3.5" />
                          Merge Task Pack
                        </button>
                      )}

                      {!readOnly && onExportWebhook && (
                        <button
                          type="button"
                          disabled={notes.actionItems.length === 0}
                          onClick={() => {
                            setWebhookFeedback(null);
                            setWebhookOpen(true);
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-indigo-500/15 hover:bg-indigo-500/25 disabled:opacity-40 border border-indigo-500/35 text-indigo-200 transition-colors"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Export Webhook
                        </button>
                      )}
                    </div>
                  </div>

                  {notes.actionItems.length === 0 ? (
                    <p className="text-sm text-slate-500">No action items were assigned.</p>
                  ) : taskViewMode === 'all' ? (
                    <div className="space-y-3">
                      {notes.actionItems.map((item) => (
                        <ActionItemCard
                          key={item.id}
                          item={item}
                          readOnly={readOnly}
                          speakers={report.speakers}
                          isAssigning={assigningItemId === item.id}
                          onStartAssign={() => setAssigningItemId(item.id)}
                          onCancelAssign={() => setAssigningItemId(null)}
                          onUpdateActionItem={onUpdateActionItem}
                          onJump={jumpToSegment}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="space-y-5">
                      {(() => {
                        const groups = new Map<string, MeetingActionItem[]>();
                        for (const item of notes.actionItems) {
                          const ownerKey = item.assignee?.trim() || 'Unassigned';
                          const list = groups.get(ownerKey) ?? [];
                          list.push(item);
                          groups.set(ownerKey, list);
                        }
                        const sortedOwners = Array.from(groups.keys()).sort((a, b) => {
                          if (a === 'Unassigned') return 1;
                          if (b === 'Unassigned') return -1;
                          return a.localeCompare(b);
                        });
                        return sortedOwners.map((owner) => {
                          const items = groups.get(owner) ?? [];
                          return (
                            <div key={owner} className="space-y-2.5">
                              <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                                  <User className="w-3.5 h-3.5 text-indigo-400" />
                                  {owner}
                                </span>
                                <span className="text-[11px] text-slate-400">
                                  {items.length} {items.length === 1 ? 'task' : 'tasks'}
                                </span>
                              </div>
                              <div className="space-y-3">
                                {items.map((item) => (
                                  <ActionItemCard
                                    key={item.id}
                                    item={item}
                                    readOnly={readOnly}
                                    speakers={report.speakers}
                                    isAssigning={assigningItemId === item.id}
                                    onStartAssign={() => setAssigningItemId(item.id)}
                                    onCancelAssign={() => setAssigningItemId(null)}
                                    onUpdateActionItem={onUpdateActionItem}
                                    onJump={jumpToSegment}
                                  />
                                ))}
                              </div>
                            </div>
                          );
                        });
                      })()}
                    </div>
                  )}

                  {mergeOpen && !readOnly && onMergeTasks && (
                    <div
                      role="dialog"
                      aria-modal="true"
                      aria-label="Merge Task Pack"
                      className="rounded-xl bg-slate-900 border border-slate-700 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-semibold text-slate-100">Merge Task Pack</h3>
                        <button
                          type="button"
                          onClick={() => setMergeOpen(false)}
                          aria-label="Close merge modal"
                          className="text-slate-400 hover:text-slate-200"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <p className="text-xs text-slate-400">
                        Paste a copied Task Pack JSON (from another report or teammate). Existing tasks
                        with the same ID are skipped automatically.
                      </p>
                      <textarea
                        rows={4}
                        value={mergeJsonDraft}
                        onChange={(e) => setMergeJsonDraft(e.target.value)}
                        placeholder='{"version":1,"actionItems":[...]}'
                        aria-label="Task Pack JSON"
                        className="w-full rounded-lg bg-slate-950 border border-slate-700 p-2.5 font-mono text-xs text-slate-200 focus:outline-none focus:border-indigo-400"
                      />
                      {mergeFeedback && (
                        <p
                          className={`text-xs ${
                            mergeFeedback.ok ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                        >
                          {mergeFeedback.text}
                        </p>
                      )}
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setMergeOpen(false)}
                          className="px-3 py-1.5 rounded-lg text-xs text-slate-300 bg-slate-800 hover:bg-slate-700"
                        >
                          Close
                        </button>
                        <button
                          type="button"
                          disabled={mergeSubmitting}
                          onClick={async () => {
                            setMergeFeedback(null);
                            let parsed: unknown;
                            try {
                              parsed = JSON.parse(mergeJsonDraft);
                            } catch {
                              setMergeFeedback({ ok: false, text: 'Invalid JSON payload.' });
                              return;
                            }
                            const items = Array.isArray(parsed)
                              ? parsed
                              : parsed &&
                                  typeof parsed === 'object' &&
                                  Array.isArray((parsed as { actionItems?: unknown }).actionItems)
                                ? (parsed as { actionItems: unknown[] }).actionItems
                                : null;
                            if (!items || items.length === 0) {
                              setMergeFeedback({
                                ok: false,
                                text: 'Expected non-empty actionItems array.',
                              });
                              return;
                            }
                            setMergeSubmitting(true);
                            try {
                              const res = await onMergeTasks(items as MeetingActionItem[]);
                              if (res) {
                                setMergeFeedback({
                                  ok: true,
                                  text: `Merged ${res.mergedCount} task(s), skipped ${res.skippedCount} duplicate(s).`,
                                });
                                setMergeJsonDraft('');
                              } else {
                                setMergeFeedback({
                                  ok: false,
                                  text: 'Failed to merge tasks.',
                                });
                              }
                            } finally {
                              setMergeSubmitting(false);
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white"
                        >
                          {mergeSubmitting ? 'Merging...' : 'Merge Tasks'}
                        </button>
                      </div>
                    </div>
                  )}

                  {webhookOpen && !readOnly && onExportWebhook && (
                    <div
                      role="dialog"
                      aria-modal="true"
                      aria-label="Export Action Items to Webhook"
                      className="rounded-xl bg-slate-900 border border-slate-700 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-semibold text-slate-100">
                          Export Action Items to Webhook
                        </h3>
                        <button
                          type="button"
                          onClick={() => setWebhookOpen(false)}
                          aria-label="Close webhook modal"
                          className="text-slate-400 hover:text-slate-200"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="grid sm:grid-cols-3 gap-2.5">
                        <label className="space-y-1 text-xs text-slate-300">
                          <span>Format</span>
                          <select
                            value={webhookFormat}
                            onChange={(e) =>
                              setWebhookFormat(e.target.value as WebhookExportFormat)
                            }
                            aria-label="Webhook format"
                            className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-400"
                          >
                            <option value="generic">Generic JSON</option>
                            <option value="jira">Jira Incoming Webhook</option>
                            <option value="ado">Azure DevOps (ADO)</option>
                          </select>
                        </label>
                        <label className="sm:col-span-2 space-y-1 text-xs text-slate-300">
                          <span>Webhook URL (public HTTP/HTTPS)</span>
                          <input
                            type="url"
                            value={webhookUrlDraft}
                            onChange={(e) => setWebhookUrlDraft(e.target.value)}
                            placeholder="https://hooks.example.com/..."
                            aria-label="Webhook URL"
                            className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-indigo-400"
                          />
                        </label>
                      </div>
                      {webhookFeedback && (
                        <p
                          className={`text-xs ${
                            webhookFeedback.ok ? 'text-emerald-300' : 'text-rose-300'
                          }`}
                        >
                          {webhookFeedback.text}
                        </p>
                      )}
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setWebhookOpen(false)}
                          className="px-3 py-1.5 rounded-lg text-xs text-slate-300 bg-slate-800 hover:bg-slate-700"
                        >
                          Close
                        </button>
                        <button
                          type="button"
                          disabled={webhookSubmitting || !webhookUrlDraft.trim()}
                          onClick={async () => {
                            setWebhookSubmitting(true);
                            setWebhookFeedback(null);
                            try {
                              const res = await onExportWebhook(
                                webhookUrlDraft.trim(),
                                webhookFormat
                              );
                              setWebhookFeedback({ ok: res.ok, text: res.message });
                            } finally {
                              setWebhookSubmitting(false);
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white"
                        >
                          {webhookSubmitting ? 'Sending...' : 'Send to Webhook'}
                        </button>
                      </div>
                    </div>
                  )}
                </section>

                <section className="rounded-2xl bg-[#111827] border border-slate-800 p-6 space-y-4">
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
                    Unresolved Issues ({notes.unresolvedIssues.length})
                  </h2>

                  {notes.unresolvedIssues.length === 0 ? (
                    <p className="text-sm text-slate-500">No unresolved issues flagged.</p>
                  ) : (
                    <div className="space-y-3">
                      {notes.unresolvedIssues.map((u) => (
                        <article
                          key={u.id}
                          className="rounded-xl bg-slate-950/60 border border-slate-800/90 p-4 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-start gap-2">
                              <HelpCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                              <p className="text-sm text-slate-200">{u.issue}</p>
                            </div>
                            <VerificationBadge verified={u.verified} />
                          </div>
                          <div className="pl-6">
                            <EvidenceButtons
                              segmentIds={u.evidenceSegmentIds}
                              onJump={jumpToSegment}
                            />
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>

          <aside className="lg:col-span-5 rounded-2xl bg-[#111827] border border-slate-800 flex flex-col lg:sticky lg:top-6">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-300">
                  Transcript
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Click any evidence pill to jump here
                </p>
              </div>
              <span className="text-xs text-slate-400">
                {report.transcript.length} segments
              </span>
            </div>

            {report.bookmarks && report.bookmarks.length > 0 && (
              <div className="px-4 py-3 border-b border-slate-800/80 bg-slate-950/30 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300/90">
                  <Bookmark className="w-3 h-3" />
                  <span>Bookmarked Moments ({report.bookmarks.length})</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {report.bookmarks.map((bm) => {
                    const targetSegId = findNearestSegmentId(report.transcript, bm.timestampMs);
                    return (
                      <button
                        key={bm.id}
                        type="button"
                        disabled={!targetSegId}
                        onClick={() => {
                          if (targetSegId) jumpToSegment(targetSegId);
                        }}
                        title={
                          targetSegId
                            ? `Jump to ${targetSegId} (${formatDuration(bm.timestampMs)})`
                            : formatDuration(bm.timestampMs)
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-200 transition-colors disabled:opacity-50"
                      >
                        <span className="font-mono text-[11px] text-amber-300">
                          {formatDuration(bm.timestampMs)}
                        </span>
                        <span>{bm.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="vinxa-scroll p-4 max-h-[70vh] overflow-y-auto space-y-2.5">
              {report.transcript.length === 0 ? (
                <p className="text-sm text-slate-500 p-2">No transcript segments available.</p>
              ) : (
                report.transcript.map((seg) => {
                  const isHighlighted = highlightedId === seg.id;
                  const badgeCls = getSpeakerBadgeClass(seg.speakerLabel, seg.speakerUncertain);
                  return (
                    <div
                      key={`${seg.stage}-${seg.id}`}
                      ref={(el) => {
                        segmentRefs.current[seg.id] = el;
                      }}
                      data-segment-id={seg.id}
                      className={`rounded-xl p-3 border transition-all duration-300 ${
                        isHighlighted
                          ? 'bg-indigo-500/15 border-indigo-400 ring-2 ring-indigo-400/50'
                          : 'bg-slate-950/50 border-slate-800/80'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2 mb-1.5">
                        <span className="font-mono text-[11px] text-slate-400">
                          {seg.id} · {formatDuration(seg.startMs)}–{formatDuration(seg.endMs)}
                        </span>
                        <span className={`px-2 py-0.5 rounded-md text-[11px] font-medium border ${badgeCls}`}>
                          {seg.speakerLabel ?? 'Unassigned'}
                          {seg.stage === 'live'
                            ? ' (live fallback)'
                            : seg.speakerUncertain
                              ? ' (uncertain)'
                              : ''}
                        </span>
                      </div>
                      <p className="text-sm text-slate-200 leading-relaxed">{seg.text}</p>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
