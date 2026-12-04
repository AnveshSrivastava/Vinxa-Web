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
      <div className="min-h-screen flex items-center justify-center px-4 bg-[#FFF8F3]">
        <div className="rounded-2xl bg-[#FFFDFB] border border-[#F3D8C8] px-6 py-5 text-sm text-[#7A6256] shadow-sm shadow-[#E8C5B0]/25">
          Loading shared meeting report…
        </div>
      </div>
    );
  }

  if (notFoundMsg || !report) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4 bg-[#FFF8F3]">
        <div
          role="alert"
          className="w-full max-w-md rounded-2xl bg-[#FFFDFB] border border-[#F5C2BE] p-6 flex items-start gap-3 text-[#A8322D] shadow-sm shadow-[#E8C5B0]/25"
        >
          <AlertCircle className="w-5 h-5 text-[#D1433E] shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h1 className="text-base font-semibold text-[#2D1E17]">Shared Report Unavailable</h1>
            <p className="text-sm text-[#7A6256]">
              {notFoundMsg ?? 'Shared meeting report not found.'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return <MeetingReportView report={report} readOnly={true} />;
}
