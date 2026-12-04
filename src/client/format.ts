export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const secs = String(totalSec % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export function formatTimestamp(epochMs: number): string {
  return new Date(epochMs).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

const SPEAKER_PALETTE = [
  'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  'bg-sky-500/15 text-sky-300 border-sky-500/30',
  'bg-violet-500/15 text-violet-300 border-violet-500/30',
  'bg-teal-500/15 text-teal-300 border-teal-500/30',
];

export function getSpeakerBadgeClass(speakerLabel?: string, uncertain?: boolean): string {
  if (uncertain || !speakerLabel || speakerLabel === 'Unknown Speaker') {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  }
  const match = /(\d+)$/.exec(speakerLabel);
  const idx = match ? (Number(match[1]) - 1) % SPEAKER_PALETTE.length : 0;
  return SPEAKER_PALETTE[Math.max(0, idx)];
}
