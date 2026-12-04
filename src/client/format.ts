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
  'bg-[#FFE5D4] text-[#A83E20] border-[#F5BFA3]',
  'bg-[#E7F6EC] text-[#1F6B45] border-[#B7E4C7]',
  'bg-[#EAF4FB] text-[#1F5E8C] border-[#BFE0F5]',
  'bg-[#F3ECFC] text-[#5B3B99] border-[#D9C7F5]',
  'bg-[#FFF0DC] text-[#9A4E12] border-[#F7D3A1]',
];

export function getSpeakerBadgeClass(speakerLabel?: string, uncertain?: boolean): string {
  if (uncertain || !speakerLabel || speakerLabel === 'Unknown Speaker') {
    return 'bg-[#FFF4D6] text-[#8F5B0B] border-[#F3D89B]';
  }
  const match = /(\d+)$/.exec(speakerLabel);
  const idx = match ? (Number(match[1]) - 1) % SPEAKER_PALETTE.length : 0;
  return SPEAKER_PALETTE[Math.max(0, idx)];
}
