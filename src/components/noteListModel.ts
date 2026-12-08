// Plain helpers for the notes list: sort order, date groups, short times and a clean one-line preview.
// No storage or screen code here, so they are easy to test.

export type NoteSort = "manual" | "edited" | "title";

export const SORTS: { value: NoteSort; label: string }[] = [
  { value: "manual", label: "Manual" },
  { value: "edited", label: "Last edited" },
  { value: "title", label: "A to Z" },
];

export function readSort(raw: string | null | undefined): NoteSort {
  return raw === "edited" || raw === "title" ? raw : "manual";
}

/** Manual keeps the order the person dragged the notes into. */
export function sortNotes<T extends { title: string; updated_at: string }>(notes: T[], sort: NoteSort): T[] {
  if (sort === "edited") return [...notes].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  if (sort === "title") {
    return [...notes].sort((a, b) =>
      (a.title.trim() || "Untitled").localeCompare(b.title.trim() || "Untitled", undefined, { sensitivity: "base", numeric: true }));
  }
  return notes;
}

export type DayGroup = "Today" | "Yesterday" | "Previous 7 days" | "Earlier";

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const DAY = 86_400_000;
/** Whole calendar days between two moments, by the local clock (daylight saving safe). */
const daysBetween = (from: Date, to: Date) => Math.round((dayStart(to) - dayStart(from)) / DAY);

export function dayGroup(iso: string, now: Date): DayGroup {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Earlier";
  const ago = daysBetween(date, now);
  if (ago <= 0) return "Today";
  if (ago === 1) return "Yesterday";
  return ago < 7 ? "Previous 7 days" : "Earlier";
}

/** Neighbouring notes in the same group share one heading; the order of the notes never changes. */
export function groupByDay<T extends { updated_at: string }>(notes: T[], now: Date): { label: DayGroup; notes: T[] }[] {
  const groups: { label: DayGroup; notes: T[] }[] = [];
  for (const note of notes) {
    const label = dayGroup(note.updated_at, now);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.notes.push(note);
    else groups.push({ label, notes: [note] });
  }
  return groups;
}

/** "2:05 pm" for today, the weekday within the last week, otherwise "5 Dec" (with the year when it differs). */
export function rowTime(iso: string, now: Date, locale?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const ago = daysBetween(date, now);
  if (ago <= 0) return date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  if (ago < 7) return date.toLocaleDateString(locale, { weekday: "short" });
  return date.toLocaleDateString(locale, date.getFullYear() === now.getFullYear()
    ? { day: "numeric", month: "short" }
    : { day: "numeric", month: "short", year: "numeric" });
}

/** The first real words of a note: not its title again, and no leftover list or heading marks. */
export function cleanExcerpt(title: string, excerpt: string): string {
  let text = excerpt.replace(/\s+/g, " ").trim();
  const name = title.trim();
  if (name && text.toLowerCase().startsWith(name.toLowerCase())) text = text.slice(name.length);
  for (;;) {
    const next = text.replace(/^[\s:–—|·.,-]+/, "").replace(/^(?:#{1,6}|[>*+-]|\[[ xX]\]|\d+[.)])\s+/, "");
    if (next === text) break;
    text = next;
  }
  return text || "No text yet";
}

/** Splits text around case-insensitive matches of each search word, so a row can bold what was found. */
export function splitMatches(text: string, query: string): { text: string; hit: boolean }[] {
  const words = [...new Set(query.toLowerCase().split(/\s+/).filter(Boolean))]
    .sort((a, b) => b.length - a.length)
    .map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length || !text) return [{ text, hit: false }];
  const parts: { text: string; hit: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(new RegExp(words.join("|"), "gi"))) {
    const at = m.index ?? 0;
    if (at > last) parts.push({ text: text.slice(last, at), hit: false });
    parts.push({ text: m[0], hit: true });
    last = at + m[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), hit: false });
  return parts.length ? parts : [{ text, hit: false }];
}

export const MAX_GAP = 1500;
/** Empty space between where a note is dropped and the edge of its neighbour, in pixels (0 when dropped on a row). */
export function spaceFor(y: number, rect: { top: number; bottom: number }, after: boolean): number {
  const gap = after ? y - rect.bottom : rect.top - y;
  return Math.round(Math.min(MAX_GAP, Math.max(0, gap)));
}

/** Reads the saved gaps; anything odd is dropped. */
export function readGaps(raw: string | null | undefined): Record<string, number> {
  try {
    const data = JSON.parse(raw ?? "{}");
    const out: Record<string, number> = {};
    if (data && typeof data === "object") {
      for (const [id, v] of Object.entries(data)) if (typeof v === "number" && v > 0) out[id] = Math.min(MAX_GAP, Math.round(v));
    }
    return out;
  } catch { return {}; }
}

export type Spot = { x: number; y: number };
export const CARD_H = 60;
export const CARD_STEP = 62;
/** Cards fill the pane; x is always the middle: notes move up and down only. */
export const BASE_X = 8;
export const SLACK = 0;
/** The most empty space allowed above any note, so nothing can be lost far down the list. */
export const MAX_VOID = 600;

/** Saved free positions; anything odd is dropped. */
export function readSpots(raw: string | null | undefined): Record<string, Spot> {
  try {
    const data = JSON.parse(raw ?? "{}");
    const out: Record<string, Spot> = {};
    if (data && typeof data === "object") {
      for (const [id, v] of Object.entries(data as Record<string, unknown>)) {
        const s = v as Partial<Spot> | null;
        if (s && Number.isFinite(s.x) && Number.isFinite(s.y)) out[id] = { x: Math.max(-SLACK, Math.min(SLACK, Math.round(s.x!))) || 0, y: Math.max(0, Math.round(s.y!)) };
      }
    }
    return out;
  } catch { return {}; }
}

/** Where every note sits: its saved spot, or the next free row under everything already placed. */
export function layoutSpots(ids: string[], placed: Record<string, Spot>): Record<string, Spot> {
  const spots: Record<string, Spot> = {};
  let bottom = 0;
  // A note left far below the rest is pulled back so the list never ends in a long empty stretch.
  let reach = 0;
  for (const id of ids.filter((i) => placed[i]).sort((a, b) => placed[a].y - placed[b].y)) {
    const y = Math.min(placed[id].y, reach + MAX_VOID);
    spots[id] = { x: placed[id].x, y };
    reach = Math.max(reach, y);
    bottom = Math.max(bottom, y + CARD_STEP);
  }
  for (const id of ids) if (!placed[id]) { spots[id] = { x: 0, y: bottom }; bottom += CARD_STEP; }
  return spots;
}

/** The nearest row to y that does not sit on top of another note (a note dropped on one lands just above or below it). */
export function settle(y: number, others: number[]): number {
  const free = (v: number) => v >= 0 && others.every((o) => Math.abs(v - o) >= CARD_STEP);
  const start = Math.max(0, Math.round(y));
  if (free(start)) return start;
  const options = others.flatMap((o) => [o - CARD_STEP, o + CARD_STEP]).filter(free);
  if (!options.length) return start;
  return options.reduce((best, v) => (Math.abs(v - start) < Math.abs(best - start) ? v : best));
}
