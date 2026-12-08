// What the Spaces page says about each space: its newest page, how lively it is, and the recent notes.

type NoteLike = { id: string; space_id: string; title: string; excerpt: string; updated_at: string };

/** "just now", "45 min ago", "5 h ago", "yesterday", "5 days ago", "Oct 1", "Oct 2025". */
export function ago(iso: string, now = Date.now()): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 2) return "yesterday";
  if (days < 7) return `${days} days ago`;
  const date = new Date(at);
  return date.getFullYear() === new Date(now).getFullYear()
    ? date.toLocaleDateString("en-US", { month: "short", day: "numeric" })
    : date.toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

export type SpaceFacts<N extends NoteLike = NoteLike> = { latest: N; count: number };

/** Each space's newest note and how many notes it holds. */
export function spaceFacts<N extends NoteLike>(notes: readonly N[]): Map<string, SpaceFacts<N>> {
  const out = new Map<string, SpaceFacts<N>>();
  for (const n of notes) {
    const was = out.get(n.space_id);
    if (!was) out.set(n.space_id, { latest: n, count: 1 });
    else { was.count++; if (n.updated_at > was.latest.updated_at) was.latest = n; }
  }
  return out;
}

/** The notes changed most lately, leaving out those in spaces that are put away. */
export function recentNotes<N extends NoteLike>(notes: readonly N[], count: number, away: ReadonlySet<string> = new Set()): N[] {
  return notes.filter(n => !away.has(n.space_id)).sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, count);
}

/** Folders a new space can start with. */
export const TEMPLATES: { id: string; name: string; folders: string[] }[] = [
  { id: "blank", name: "Blank", folders: [] },
  { id: "class", name: "Class", folders: ["Lectures", "Assignments", "Exams"] },
  { id: "project", name: "Project", folders: ["Plan", "Notes", "Done"] },
  { id: "journal", name: "Journal", folders: ["Entries", "Ideas"] },
];
