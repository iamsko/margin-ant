// Timers, tools and torque values written inline in a note, like {timer 10 min}, {tool: 17 mm socket} and {torque: 120 Nm}.
// They stay plain text in the note's Markdown; the editor only draws them as chips.

/** "10", "10m", "10 min", "1h 30m", "90 s", "1:30" -> seconds. Bare numbers are minutes. */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  const clock = /^(\d{1,3}):(\d{2})$/.exec(t);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t) * 60);
  const unit: Record<string, number> = { h: 3600, hr: 3600, hrs: 3600, hour: 3600, hours: 3600, m: 60, min: 60, mins: 60, minute: 60, minutes: 60, s: 1, sec: 1, secs: 1, second: 1, seconds: 1 };
  let total = 0;
  let seen = false;
  const parts = t.replace(/\band\b|,/g, " ").trim();
  const re = /(\d+(?:\.\d+)?)\s*([a-z]+)/g;
  let left = parts;
  for (const m of parts.matchAll(re)) {
    const u = unit[m[2]];
    if (!u) return null;
    total += Number(m[1]) * u;
    seen = true;
    left = left.replace(m[0], "");
  }
  return seen && !left.trim() && total > 0 ? Math.round(total) : null;
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const mm = String(m).padStart(2, "0"), ss = String(r).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

/** A short spoken form for a duration: "1 h 30 min". */
export function describeDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
  return [h ? `${h} h` : "", m ? `${m} min` : "", s ? `${s} s` : ""].filter(Boolean).join(" ") || "0 s";
}

export type NoteToken = { kind: "timer" | "tool" | "torque"; start: number; end: number; value: string; seconds?: number };

const TOKEN = /\{\s*(timer|tool|torque)\s*:?\s*([^}]*?)\s*\}/gi;

/** Every timer, tool and torque token in some text, in order. A timer with an unreadable time is left alone. */
export function findTokens(text: string): NoteToken[] {
  const out: NoteToken[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const kind = m[1].toLowerCase() as NoteToken["kind"];
    const start = m.index ?? 0;
    if (kind === "timer") {
      const seconds = parseDuration(m[2]);
      if (seconds === null) continue;
      out.push({ kind, start, end: start + m[0].length, value: m[2], seconds });
    } else if (m[2]) out.push({ kind, start, end: start + m[0].length, value: m[2] });
  }
  return out;
}

/** The text with its tokens removed, for showing a step on its own. */
export function stripTokens(text: string): string {
  return text.replace(TOKEN, "").replace(/\s{2,}/g, " ").trim();
}
