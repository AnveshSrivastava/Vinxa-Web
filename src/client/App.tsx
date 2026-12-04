import { useEffect, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { AudioCaptureEngine } from '../audio/AudioCaptureEngine';
import type { AudioSourceMode, CaptureStatus, RecordedAudioResult } from '../audio/types';
import type {
  LiveConnectionState,
  LiveTranscriptSegment,
  MeetingActionItem,
  MeetingBookmark,
  MeetingDto,
  MeetingLanguage,
  ShareLinkResponse,
  WebhookExportFormat,
} from '../shared/protocol';
import { LiveTranscriptionClient } from '../transcription/LiveTranscriptionClient';
import { LandingSetupView } from './components/LandingSetupView';
import { type ActionItemPatch, MeetingReportView } from './components/MeetingReportView';
import { ProcessingView } from './components/ProcessingView';
import { RecordingView } from './components/RecordingView';
import {
  clearRecentMeetings,
  loadRecentMeetings,
  rememberMeeting,
  type RecentMeetingEntry,
} from './recentMeetings';
import { SharedReportView } from './SharedReportView';

type ActiveScreen = 'setup' | 'recording' | 'processing' | 'report';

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

  const [screen, setScreen] = useState<ActiveScreen>('setup');
  const [titleInput, setTitleInput] = useState('Product & Engineering Sync');
  const [source, setSource] = useState<AudioSourceMode>('microphone');
  const [language, setLanguage] = useState<MeetingLanguage>('auto');
  const [bookmarks, setBookmarks] = useState<MeetingBookmark[]>([]);
  const [captureStatus, setCaptureStatus] = useState<CaptureStatus>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [rmsLevel, setRmsLevel] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const [liveState, setLiveState] = useState<LiveConnectionState>('idle');
  const [liveDetail, setLiveDetail] = useState<string | null>(null);
  const [liveSegments, setLiveSegments] = useState<LiveTranscriptSegment[]>([]);
  const [interimText, setInterimText] = useState('');

  const [meeting, setMeeting] = useState<MeetingDto | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(false);
  const [initialNotFound, setInitialNotFound] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingStep, setProcessingStep] = useState('Diarizing speakers & generating notes…');
  const [isBusyAction, setIsBusyAction] = useState(false);
  const [sharePath, setSharePath] = useState<string | null>(null);
  const [recentMeetings, setRecentMeetings] = useState<RecentMeetingEntry[]>(() =>
    loadRecentMeetings()
  );
  const [initialHighlightSegmentId, setInitialHighlightSegmentId] = useState<string | null>(null);

  useEffect(() => {
    if (meeting?.id) {
      setRecentMeetings(rememberMeeting({ id: meeting.id, title: meeting.title }));
    }
  }, [meeting?.id, meeting?.title]);

  async function openMeetingById(
    targetId: string,
    segmentId?: string | null,
    pushHistory = true
  ) {
    const cleanSeg = segmentId?.trim() || null;
    if (pushHistory) {
      const url = cleanSeg
        ? `/meetings/${encodeURIComponent(targetId)}?seg=${encodeURIComponent(cleanSeg)}`
        : `/meetings/${encodeURIComponent(targetId)}`;
      window.history.pushState({}, '', url);
    }

    setLoadingInitial(true);
    setInitialNotFound(null);
    setInitialHighlightSegmentId(cleanSeg);
    try {
      const r = await fetch(`/api/meetings/${encodeURIComponent(targetId)}`);
      if (!r.ok) {
        setInitialNotFound('This meeting report could not be found.');
        return;
      }
      const data = (await r.json()) as MeetingDto;
      setMeeting(data);
      setTitleInput(data.title);
      setSource(data.source);
      setLanguage(data.language);
      setBookmarks(data.bookmarks);
      setSharePath(data.shareToken ? `/s/${data.shareToken}` : null);
      setScreen('report');
    } catch {
      setInitialNotFound('Failed to load meeting report.');
    } finally {
      setLoadingInitial(false);
    }
  }

  useEffect(() => {
    function syncFromLocation() {
      const pathMatch = window.location.pathname.match(/^\/meetings\/([A-Za-z0-9_-]+)$/);
      const params = new URLSearchParams(window.location.search);
      const initialId = pathMatch?.[1] ?? params.get('meetingId');
      const segParam = params.get('seg');
      if (initialId) {
        void openMeetingById(initialId, segParam, false);
      } else {
        setMeeting(null);
        setInitialHighlightSegmentId(null);
        setScreen('setup');
      }
    }

    syncFromLocation();
    window.addEventListener('popstate', syncFromLocation);
    return () => window.removeEventListener('popstate', syncFromLocation);
  }, []);

  useEffect(() => {
    if (captureStatus !== 'recording') return;
    const timer = window.setInterval(() => {
      if (engineRef.current) {
        setElapsedMs(engineRef.current.getElapsedMs());
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [captureStatus]);

  useEffect(() => {
    return () => {
      liveClientRef.current?.dispose();
      void engineRef.current?.dispose();
    };
  }, []);

  async function uploadAndProcess(meetingId: string, result: RecordedAudioResult) {
    setScreen('processing');
    setIsProcessing(true);
    setProcessingStep('Uploading audio & running speaker transcription…');
    setErrorMsg(null);
    setNoticeMsg(null);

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
        setErrorMsg(data.error ?? 'Meeting processing failed.');
        setIsProcessing(false);
        return;
      }

      setMeeting(data);
      if (data.shareToken) setSharePath(`/s/${data.shareToken}`);
      setIsProcessing(false);
      setScreen('report');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Upload or processing failed.');
      setIsProcessing(false);
    }
  }

  async function handleStart() {
    setErrorMsg(null);
    setNoticeMsg(null);
    setElapsedMs(0);
    setLiveSegments([]);
    setInterimText('');
    setLiveDetail(null);
    setBookmarks([]);
    setMeeting(null);
    setSharePath(null);

    liveClientRef.current?.dispose();
    await engineRef.current?.dispose();

    const cleanTitle = titleInput.trim() || 'Untitled Meeting';
    let created: MeetingDto;
    try {
      const res = await fetch('/api/meetings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: cleanTitle, source, language }),
      });
      if (!res.ok) {
        throw new Error(`Unable to initialize meeting (${res.status}).`);
      }
      created = (await res.json()) as MeetingDto;
      setMeeting(created);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to start meeting session.');
      return;
    }

    activeMeetingIdRef.current = created.id;

    const liveClient = new LiveTranscriptionClient(created.id, {
      onStateChange: (next, detail) => {
        setLiveState(next);
        setLiveDetail(detail ?? null);
      },
      onInterim: (text) => setInterimText(text),
      onSegmentsChange: (segs) => setLiveSegments(segs),
      onError: (msg) => setLiveDetail(msg),
    });
    liveClientRef.current = liveClient;

    const engine = new AudioCaptureEngine({
      onStatusChange: (next) => setCaptureStatus(next),
      onLevel: (rms) => setRmsLevel(rms),
      onPcmChunk: (chunk, tMs) => {
        setElapsedMs(tMs);
        liveClient.sendPcmChunk(chunk, tMs);
      },
      onError: (err) => {
        setErrorMsg(err.message);
      },
      onStopped: (result) => {
        setElapsedMs(result.durationMs);
        setInterimText('');
        liveClient.stop();
        if (result.stoppedReason === 'track_ended') {
          setNoticeMsg('Tab sharing stopped externally — your recording was preserved.');
        }
        const id = activeMeetingIdRef.current;
        if (id) {
          window.history.pushState({}, '', `/meetings/${id}`);
          void uploadAndProcess(id, result);
        }
      },
    });

    engineRef.current = engine;
    try {
      await engine.start(source);
      liveClient.connect();
      setScreen('recording');
    } catch {
      liveClient.dispose();
      setScreen('setup');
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

  async function handleRetryEnrichment() {
    if (!meeting) return;
    setScreen('processing');
    setIsProcessing(true);
    setProcessingStep('Retrying speaker transcription & intelligence…');
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/meetings/${encodeURIComponent(meeting.id)}/retry`, {
        method: 'POST',
      });
      const data = (await res.json()) as MeetingDto & { error?: string; meeting?: MeetingDto };
      if (!res.ok) {
        if (data.meeting) setMeeting(data.meeting);
        setErrorMsg(data.error ?? 'Retry failed.');
        setIsProcessing(false);
        return;
      }
      setMeeting(data);
      setIsProcessing(false);
      setScreen('report');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Retry request failed.');
      setIsProcessing(false);
    }
  }

  async function handleReanalyze() {
    if (!meeting) return;
    setIsBusyAction(true);
    setNoticeMsg(null);
    try {
      const res = await fetch(`/api/meetings/${encodeURIComponent(meeting.id)}/analyze`, {
        method: 'POST',
      });
      const data = (await res.json()) as MeetingDto & { error?: string; meeting?: MeetingDto };
      if (!res.ok) {
        if (data.meeting) setMeeting(data.meeting);
        setNoticeMsg(data.error ?? 'Analysis failed.');
      } else {
        setMeeting(data);
      }
    } catch (err) {
      setNoticeMsg(err instanceof Error ? err.message : 'Analysis request failed.');
    } finally {
      setIsBusyAction(false);
    }
  }

  async function handleSaveTitle(nextTitle: string) {
    if (!meeting) return;
    const res = await fetch(`/api/meetings/${encodeURIComponent(meeting.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: nextTitle }),
    });
    if (res.ok) {
      const updated = (await res.json()) as MeetingDto;
      setMeeting(updated);
      setTitleInput(updated.title);
    }
  }

  async function handleUpdateActionItem(itemId: string, patch: ActionItemPatch) {
    if (!meeting) return;
    const res = await fetch(
      `/api/meetings/${encodeURIComponent(meeting.id)}/action-items/${encodeURIComponent(itemId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      }
    );
    if (res.ok) {
      const updated = (await res.json()) as MeetingDto;
      setMeeting(updated);
    }
  }

  async function handleUpdateSpeakerName(speakerId: string, displayName: string) {
    if (!meeting) return;
    const res = await fetch(
      `/api/meetings/${encodeURIComponent(meeting.id)}/speakers/${encodeURIComponent(speakerId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName }),
      }
    );
    if (res.ok) {
      const updated = (await res.json()) as MeetingDto;
      setMeeting(updated);
    }
  }

  async function handleMergeTasks(actionItems: MeetingActionItem[]) {
    if (!meeting) return null;
    const res = await fetch(`/api/meetings/${encodeURIComponent(meeting.id)}/merge-tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actionItems }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      mergedCount: number;
      skippedCount: number;
      meeting: MeetingDto;
    };
    setMeeting(data.meeting);
    return { mergedCount: data.mergedCount, skippedCount: data.skippedCount };
  }

  async function handleExportWebhook(webhookUrl: string, format: WebhookExportFormat) {
    if (!meeting) return { ok: false, message: 'No active meeting.' };
    const res = await fetch(`/api/meetings/${encodeURIComponent(meeting.id)}/export-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ webhookUrl, format }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      status?: number;
      itemCount?: number;
      error?: string;
    };
    if (!res.ok) {
      return { ok: false, message: body.error || `Export failed (HTTP ${res.status})` };
    }
    return {
      ok: true,
      message: `Exported ${body.itemCount ?? 0} task(s) to ${format.toUpperCase()} (HTTP ${body.status ?? 200}).`,
    };
  }

  async function handleGenerateShare() {
    if (!meeting) return;
    setIsBusyAction(true);
    setNoticeMsg(null);
    try {
      const res = await fetch(`/api/meetings/${encodeURIComponent(meeting.id)}/share`, {
        method: 'POST',
      });
      if (!res.ok) throw new Error(`Share failed (${res.status})`);
      const data = (await res.json()) as ShareLinkResponse;
      setSharePath(data.sharePath);
      setMeeting((prev) => (prev ? { ...prev, shareToken: data.shareToken } : prev));
    } catch (err) {
      setNoticeMsg(err instanceof Error ? err.message : 'Failed to generate share link.');
    } finally {
      setIsBusyAction(false);
    }
  }

  async function handleAddBookmark(label: string) {
    const meetingId = activeMeetingIdRef.current ?? meeting?.id;
    if (!meetingId) return;

    const timestampMs = engineRef.current ? engineRef.current.getElapsedMs() : elapsedMs;
    try {
      const res = await fetch(`/api/meetings/${encodeURIComponent(meetingId)}/bookmarks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timestampMs, label }),
      });
      if (!res.ok) return;
      const saved = (await res.json()) as MeetingBookmark;
      setBookmarks((prev) => [...prev, saved]);
      setMeeting((prev) =>
        prev ? { ...prev, bookmarks: [...prev.bookmarks, saved] } : prev
      );
    } catch {
      // Keep recording uninterrupted if bookmark POST fails transiently
    }
  }

  function handleResetToNewMeeting() {
    liveClientRef.current?.dispose();
    void engineRef.current?.dispose();
    activeMeetingIdRef.current = null;
    setMeeting(null);
    setInitialHighlightSegmentId(null);
    setBookmarks([]);
    setSharePath(null);
    setErrorMsg(null);
    setNoticeMsg(null);
    setCaptureStatus('idle');
    setElapsedMs(0);
    setLiveSegments([]);
    setInterimText('');
    setRecentMeetings(loadRecentMeetings());
    window.history.pushState({}, '', '/');
    setScreen('setup');
  }

  if (loadingInitial) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 bg-[#FFF8F3]">
        <div className="rounded-2xl bg-[#FFFDFB] border border-[#F3D8C8] px-6 py-5 text-sm text-[#7A6256] shadow-sm shadow-[#E8C5B0]/25">
          Loading meeting report…
        </div>
      </div>
    );
  }

  if (initialNotFound) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 bg-[#FFF8F3]">
        <div className="w-full max-w-md rounded-2xl bg-[#FFFDFB] border border-[#F5C2BE] p-6 space-y-4 shadow-sm shadow-[#E8C5B0]/25">
          <div className="flex items-start gap-3 text-[#A8322D]">
            <AlertCircle className="w-5 h-5 text-[#D1433E] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h1 className="text-base font-semibold text-[#2D1E17]">Meeting Not Found</h1>
              <p className="text-sm text-[#7A6256]">{initialNotFound}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setInitialNotFound(null);
              handleResetToNewMeeting();
            }}
            className="rounded-xl bg-[#F4845F] hover:bg-[#E56B45] px-4 py-2 text-sm font-medium text-white shadow-sm shadow-[#F4845F]/25"
          >
            Start a New Meeting
          </button>
        </div>
      </div>
    );
  }

  if (screen === 'recording') {
    return (
      <RecordingView
        title={titleInput.trim() || 'Untitled Meeting'}
        source={source}
        language={language}
        bookmarks={bookmarks}
        status={captureStatus}
        elapsedMs={elapsedMs}
        rmsLevel={rmsLevel}
        liveState={liveState}
        liveDetail={liveDetail}
        segments={liveSegments}
        interimText={interimText}
        onAddBookmark={(label) => void handleAddBookmark(label)}
        onPause={handlePause}
        onResume={handleResume}
        onStop={() => void handleStop()}
      />
    );
  }

  if (screen === 'processing') {
    return (
      <ProcessingView
        title={meeting?.title ?? (titleInput.trim() || 'Untitled Meeting')}
        isProcessing={isProcessing}
        stepLabel={processingStep}
        errorMsg={errorMsg}
        meeting={meeting}
        onRetryEnrichment={() => void handleRetryEnrichment()}
        onViewPartialReport={() => setScreen('report')}
        onNewMeeting={handleResetToNewMeeting}
      />
    );
  }

  if (screen === 'report' && meeting) {
    return (
      <MeetingReportView
        report={meeting}
        readOnly={false}
        sharePath={sharePath}
        isBusy={isBusyAction}
        noticeMsg={noticeMsg}
        initialHighlightSegmentId={initialHighlightSegmentId}
        onSaveTitle={handleSaveTitle}
        onUpdateSpeakerName={handleUpdateSpeakerName}
        onUpdateActionItem={handleUpdateActionItem}
        onMergeTasks={handleMergeTasks}
        onExportWebhook={handleExportWebhook}
        onReanalyze={handleReanalyze}
        onRetryEnrichment={handleRetryEnrichment}
        onGenerateShare={handleGenerateShare}
        onNewMeeting={handleResetToNewMeeting}
      />
    );
  }

  return (
    <LandingSetupView
      title={titleInput}
      onTitleChange={setTitleInput}
      source={source}
      onSourceChange={setSource}
      language={language}
      onLanguageChange={setLanguage}
      isStarting={captureStatus === 'requesting_permission'}
      errorMsg={errorMsg}
      onStart={() => void handleStart()}
      recentMeetings={recentMeetings}
      onOpenRecentMeeting={(meetingId, segId) => void openMeetingById(meetingId, segId)}
      onClearRecentMeetings={() => {
        clearRecentMeetings();
        setRecentMeetings([]);
      }}
    />
  );
}
