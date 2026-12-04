import { useEffect, useState } from 'react';
import { AlertCircle, Lock } from 'lucide-react';
import type { SharedMeetingDto } from '../shared/protocol';

function formatDuration(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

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
      <main className="container">
        <section className="card">
          <p className="muted">Loading shared meeting report...</p>
        </section>
      </main>
    );
  }

  if (notFoundMsg || !report) {
    return (
      <main className="container">
        <div className="alert row" role="alert">
          <AlertCircle size={18} />
          <span>{notFoundMsg ?? 'Shared meeting report not found.'}</span>
        </div>
      </main>
    );
  }

  return (
    <main className="container">
      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h1 style={{ margin: 0 }}>{report.title}</h1>
          <span className="badge">
            <Lock size={12} style={{ verticalAlign: 'middle', marginRight: 4 }} />
            Read-Only Shared Report
          </span>
        </div>
        <p className="muted" style={{ marginTop: 6 }}>
          Source: <strong>{report.source}</strong> · Duration:{' '}
          <strong>{formatDuration(report.durationMs)}</strong> · Status:{' '}
          <strong>{report.status}</strong>
        </p>
        <div className="notice" style={{ marginTop: 10 }} role="note">
          Public read-only view: anyone with this link can view these meeting notes, but cannot edit or delete meeting data.
        </div>
      </section>

      {report.notes && (
        <section className="card">
          <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>Meeting Intelligence</h2>

          <div className="notes-section">
            <h3>Summary</h3>
            <p className="muted" style={{ color: '#0f172a' }}>{report.notes.summary}</p>
          </div>

          <div className="notes-section">
            <h3>Key Points</h3>
            <ul className="notes-list">
              {report.notes.keyPoints.map((kp, i) => (
                <li key={i}>{kp}</li>
              ))}
            </ul>
          </div>

          <div className="notes-section">
            <h3>Confirmed Decisions ({report.notes.decisions.length})</h3>
            {report.notes.decisions.length === 0 ? (
              <p className="muted">No confirmed decisions extracted.</p>
            ) : (
              <ul className="notes-list">
                {report.notes.decisions.map((d) => (
                  <li key={d.id}>
                    <span className={`badge ${d.verified ? 'verified' : 'unverified'}`} style={{ marginRight: 6 }}>
                      {d.verified ? 'Verified' : 'Unverified'}
                    </span>
                    <strong>{d.title}:</strong> {d.description}
                    {d.evidenceSegmentIds.map((segId) => (
                      <span key={segId} className="evidence-tag">{segId}</span>
                    ))}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="notes-section">
            <h3>Action Items ({report.notes.actionItems.length})</h3>
            {report.notes.actionItems.length === 0 ? (
              <p className="muted">No action items extracted.</p>
            ) : (
              <ul className="notes-list">
                {report.notes.actionItems.map((a) => (
                  <li key={a.id}>
                    <span className={`badge ${a.verified ? 'verified' : 'unverified'}`} style={{ marginRight: 6 }}>
                      {a.verified ? 'Verified' : 'Unverified'}
                    </span>
                    {a.task} — <strong>Owner:</strong> {a.assignee ?? 'Unassigned'} ·{' '}
                    <strong>Due:</strong> {a.deadline ?? 'No deadline'}
                    {a.evidenceSegmentIds.map((segId) => (
                      <span key={segId} className="evidence-tag">{segId}</span>
                    ))}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="notes-section">
            <h3>Unresolved Issues ({report.notes.unresolvedIssues.length})</h3>
            {report.notes.unresolvedIssues.length === 0 ? (
              <p className="muted">None.</p>
            ) : (
              <ul className="notes-list">
                {report.notes.unresolvedIssues.map((u) => (
                  <li key={u.id}>
                    <span className={`badge ${u.verified ? 'verified' : 'unverified'}`} style={{ marginRight: 6 }}>
                      {u.verified ? 'Verified' : 'Unverified'}
                    </span>
                    {u.issue}
                    {u.evidenceSegmentIds.map((segId) => (
                      <span key={segId} className="evidence-tag">{segId}</span>
                    ))}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      <section className="card">
        <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>Transcript</h2>
        <div className="transcript-box">
          {report.transcript.length === 0 ? (
            <p className="muted">No transcript segments available.</p>
          ) : (
            report.transcript.map((seg) => (
              <div key={`${seg.stage}-${seg.id}`} className="transcript-line">
                <span className="transcript-ts">
                  [{formatDuration(seg.startMs)}–{formatDuration(seg.endMs)}] {seg.id}
                </span>
                <span className={`speaker-pill ${seg.speakerUncertain ? 'uncertain' : ''}`}>
                  {seg.speakerLabel ?? 'Unassigned'}
                  {seg.stage === 'live' ? ' (live fallback)' : seg.speakerUncertain ? ' (uncertain)' : ''}
                </span>
                <span>{seg.text}</span>
              </div>
            ))
          )}
        </div>
      </section>
    </main>
  );
}
