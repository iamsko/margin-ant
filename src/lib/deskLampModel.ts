// The desk lamp: when it is lit, the window dims around the note, like writing under a warm lamp at night.
// Pure rules only: how the settings are read back, and when the lamp is on.

export type LampMode = "auto" | "on" | "off";

export interface LampSettings {
  mode: LampMode;
  /** How dark the room around the note gets, 0..1. */
  strength: number;
  /** The auto window, as whole hours 0..23. It may run past midnight (19 to 6). */
  from: number;
  to: number;
  /** In auto, a pull of the switch that overrides the clock until `until` (ms since 1970), the next auto change. */
  hold?: LampHold;
}

export interface LampHold { on: boolean; until: number }

/** A hold made when auto never changes (the same hour twice) lasts a day. */
const HOLD_FALLBACK = 24 * 3_600_000;

export const DEFAULT_LAMP: LampSettings = { mode: "auto", strength: 0.6, from: 19, to: 6 };

const MODES: readonly LampMode[] = ["auto", "on", "off"];

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function clampStrength(v: number): number {
  return Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
}

export function clampHour(v: number): number {
  return Math.min(23, Math.max(0, Math.floor(v)));
}

/** Reads saved settings; anything missing or broken falls back to the default. */
export function parseLamp(raw: string | null): LampSettings {
  if (!raw) return { ...DEFAULT_LAMP };
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return { ...DEFAULT_LAMP }; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ...DEFAULT_LAMP };
  const o = data as Record<string, unknown>;
  const strength = num(o.strength), from = num(o.from), to = num(o.to);
  const out: LampSettings = {
    mode: MODES.includes(o.mode as LampMode) ? (o.mode as LampMode) : DEFAULT_LAMP.mode,
    strength: strength === null ? DEFAULT_LAMP.strength : clampStrength(strength),
    from: from === null ? DEFAULT_LAMP.from : clampHour(from),
    to: to === null ? DEFAULT_LAMP.to : clampHour(to),
  };
  const h = o.hold as Record<string, unknown> | null | undefined;
  if (h && typeof h === "object" && typeof h.on === "boolean" && num(h.until) !== null) out.hold = { on: h.on, until: h.until as number };
  return out;
}

/** The settings without any hold: what to save when the mode or the hours are chosen on purpose. */
export function withoutHold(s: LampSettings): LampSettings {
  if (!s.hold) return s;
  const { hold: _hold, ...rest } = s;
  return rest;
}

const activeHold = (date: Date, s: LampSettings): LampHold | null =>
  s.mode === "auto" && s.hold && date.getTime() < s.hold.until ? s.hold : null;

/** Whether the clock is inside the auto window. The same hour twice means an empty window. */
export function isLampTime(date: Date, s: LampSettings): boolean {
  const h = date.getHours();
  if (s.from === s.to) return false;
  return s.from < s.to ? h >= s.from && h < s.to : h >= s.from || h < s.to;
}

export function lampOn(date: Date, s: LampSettings): boolean {
  if (s.mode === "on") return true;
  if (s.mode === "off") return false;
  return activeHold(date, s)?.on ?? isLampTime(date, s);
}

/**
 * The switch: in "on" or "off" it flips the mode. In auto it only overrides the clock until the next
 * auto change, then auto takes over again; switching back to what auto shows clears the override.
 */
export function toggleLamp(date: Date, s: LampSettings): LampSettings {
  const lit = lampOn(date, s);
  if (s.mode !== "auto") return { ...withoutHold(s), mode: lit ? "off" : "on" };
  if (!lit === isLampTime(date, s)) return withoutHold(s);
  const wait = msUntilNextChange(date, withoutHold(s));
  return { ...s, hold: { on: !lit, until: date.getTime() + (Number.isFinite(wait) ? wait : HOLD_FALLBACK) } };
}

/** Milliseconds until the auto lamp next switches, at the top of the hour. Infinity when it never will. */
export function msUntilNextChange(date: Date, s: LampSettings): number {
  if (s.mode !== "auto") return Infinity;
  const hold = activeHold(date, s);
  if (hold) return hold.until - date.getTime();
  if (s.from === s.to) return Infinity;
  const target = new Date(date.getTime());
  target.setHours(isLampTime(date, s) ? s.to : s.from, 0, 0, 0);
  if (target.getTime() <= date.getTime()) target.setDate(target.getDate() + 1);
  return target.getTime() - date.getTime();
}
