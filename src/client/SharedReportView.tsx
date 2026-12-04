import { useEffect, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import type { SharedMeetingDto } from '../shared/protocol';
import { MeetingReportView } from './components/MeetingReportView';

export function SharedReportView({ token }: { token: string }) {
  const [report, setReport] = useState<SharedMeetingDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFoundMsg, setNotFoundMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setNotFoundMsg(null);

    void fetch(`/api/share/${encodeURIComponent(token)}`)
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          setNotFoundMsg(body.error ?? 'This shared meeting link is invalid or unavailable.');
          setReport(null);
          return;
        }
        const data = (await res.json()) as SharedMeetingDto;
        setReport(data);
      })
      .catch(() => {
        if (!cancelled) {
          setNotFoundMsg('Failed to load shared meeting report.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="rounded-2xl bg-[#111827] border border-slate-800 px-6 py-5 text-sm text-slate-300">
          Loading shared meeting report…
        </div>
      </div>
    );
  }

  if (notFoundMsg || !report) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div
          role="alert"
          className="w-full max-w-md rounded-2xl bg-[#111827] border border-rose-500/30 p-6 flex items-start gap-3 text-rose-200"
        >
          <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h1 className="text-base font-semibold text-slate-100">Shared Report Unavailable</h1>
            <p className="text-sm text-slate-400">
              {notFoundMsg ?? 'Shared meeting report not found.'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return <MeetingReportView report={report} readOnly={true} />;
}
