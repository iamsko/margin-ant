// Plain helpers for the Calendar's Journal view. No storage here, so they are easy to test.

const pad = (n: number) => String(n).padStart(2, "0");
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateOf = (key: string) => { const [y, m, d] = key.split("-").map(Number); return new Date(y, m - 1, d, 12); };
const shift = (key: string, days: number) => { const d = dateOf(key); d.setDate(d.getDate() + days); return keyOf(d); };

export function wordCount(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

/** "Today", "Yesterday" or "Tomorrow", or null for any other day. */
export function dayLabel(day: string, today: string): string | null {
  if (day === today) return "Today";
  if (day === shift(today, -1)) return "Yesterday";
  if (day === shift(today, 1)) return "Tomorrow";
  return null;
}

/** First and last day of the month that holds `day`. */
export function monthBounds(day: string): [string, string] {
  const d = dateOf(day);
  return [keyOf(new Date(d.getFullYear(), d.getMonth(), 1, 12)), keyOf(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12))];
}

export function placeholderFor(day: string, today: string): string {
  return day === today ? "Write about today…" : day < today ? "Write about this day…" : "Write ahead…";
}
