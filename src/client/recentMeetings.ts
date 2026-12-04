export interface RecentMeetingEntry {
  id: string;
  title: string;
  updatedAt: number;
}

const STORAGE_KEY = 'vinxa.recentMeetings.v1';
const MAX_RECENT_MEETINGS = 25;

export function loadRecentMeetings(): RecentMeetingEntry[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentMeetingEntry =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as RecentMeetingEntry).id === 'string' &&
          typeof (item as RecentMeetingEntry).title === 'string' &&
          typeof (item as RecentMeetingEntry).updatedAt === 'number'
      )
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_RECENT_MEETINGS);
  } catch {
    return [];
  }
}

export function rememberMeeting(entry: { id: string; title: string }): RecentMeetingEntry[] {
  const id = entry.id.trim();
  const title = entry.title.trim() || 'Untitled Meeting';
  if (!id) return loadRecentMeetings();

  const existing = loadRecentMeetings().filter((item) => item.id !== id);
  const next: RecentMeetingEntry[] = [
    { id, title, updatedAt: Date.now() },
    ...existing,
  ].slice(0, MAX_RECENT_MEETINGS);

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota or private browsing write failures
  }
  return next;
}

export function clearRecentMeetings(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}
