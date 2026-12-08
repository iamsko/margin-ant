// The Focus room's timer: research-based rhythms, the running session, and a log of focus time.
// Pure functions only, so they can be tested without a window.

export type PhaseKind = "focus" | "break" | "long";
export type Phase = { kind: PhaseKind; minutes: number };

export type Preset = {
  id: string;
  name: string;
  /** One line under the name. */
  rhythm: string;
  /** Why it works, in plain words, with where the idea comes from. */
  why: string;
  focus: number;
  rest: number;
  longRest?: number;
  longEvery?: number;
  rounds: number;
  /** Counts up instead of down; the break is a fifth of the time worked. */
  open?: boolean;
};

export const PRESETS: Preset[] = [
  {
    id: "pomodoro", name: "Pomodoro", rhythm: "25 min focus · 5 min break · long break after 4",
    why: "Francesco Cirillo’s method. Short, fixed blocks make it easy to start, and planned breaks keep you fresh. A 2023 study found students who took scheduled breaks felt less tired and more motivated than those who chose their own breaks, while getting the same work done.",
    focus: 25, rest: 5, longRest: 20, longEvery: 4, rounds: 4,
  },
  {
    id: "hour", name: "Hour rhythm", rhythm: "50 min focus · 10 min break",
    why: "Fits neatly into each hour, the way many universities schedule classes. Long enough to get into a task, with a real break before tiredness sets in.",
    focus: 50, rest: 10, rounds: 3,
  },
  {
    id: "desktime", name: "52 / 17", rhythm: "52 min focus · 17 min break",
    why: "From DeskTime’s look at its most productive users: they worked about 52 minutes, then fully stepped away for about 17. Not a lab study, but a popular rhythm for steady office work.",
    focus: 52, rest: 17, rounds: 3,
  },
  {
    id: "ultradian", name: "Deep block", rhythm: "90 min focus · 20 min break",
    why: "Anders Ericsson found that top violinists, chess players and athletes practised in sessions of about 90 minutes or less, rarely more than four hours a day. Ninety minutes also matches the body’s rest–activity cycle described by Nathaniel Kleitman.",
    focus: 90, rest: 20, rounds: 2,
  },
  {
    id: "deep", name: "Deep work", rhythm: "2 hours focus · 30 min break · twice a day",
    why: "Cal Newport’s deep work: long, protected blocks for your hardest thinking. He suggests most people top out around four hours of truly deep work a day.",
    focus: 120, rest: 30, rounds: 2,
  },
  {
    id: "sprint", name: "Starter sprint", rhythm: "15 min focus · 3 min break",
    why: "For days when starting is the hard part. Committing to only fifteen minutes lowers the barrier, and once you have begun, keeping going is much easier.",
    focus: 15, rest: 3, rounds: 4,
  },
  {
    id: "flow", name: "Flowtime", rhythm: "Work until you lose focus · break for a fifth of it",
    why: "No alarm cuts you off mid-thought. The timer counts up; when you stop, you rest for about a fifth of the time you worked (50 minutes earns a 10 minute break).",
    focus: 0, rest: 0, rounds: 1, open: true,
  },
];

export function presetById(id: string): Preset { return PRESETS.find(p => p.id === id) ?? PRESETS[0]; }

/** The full list of phases for a rhythm: focus, break, focus, break… ending on the last focus. */
export function planFor(p: Pick<Preset, "focus" | "rest" | "longRest" | "longEvery" | "rounds" | "open">): Phase[] {
  if (p.open) return [{ kind: "focus", minutes: 0 }];
  const phases: Phase[] = [];
  for (let i = 1; i <= Math.max(1, p.rounds); i++) {
    phases.push({ kind: "focus", minutes: p.focus });
    if (i === p.rounds) break;
    const long = !!p.longRest && !!p.longEvery && i % p.longEvery === 0;
    if (p.rest > 0) phases.push({ kind: long ? "long" : "break", minutes: long ? p.longRest! : p.rest });
  }
  return phases;
}

// ---------- The running session ----------

export type Run = {
  presetId: string;
  phases: Phase[];
  index: number;
  /** When the current phase was last started or resumed; null while paused. */
  since: number | null;
  /** Time already spent in the current phase before the last pause. */
  spent: number;
  intention: string;
};

export function startRun(presetId: string, phases: Phase[], intention: string, now: number): Run {
  return { presetId, phases, index: 0, since: now, spent: 0, intention };
}
export const elapsed = (r: Run, now: number) => r.spent + (r.since === null ? 0 : Math.max(0, now - r.since));
export const phaseOf = (r: Run) => r.phases[r.index];
/** Milliseconds left in the phase; for an open (count-up) phase this is the time worked, as a negative number. */
export function remaining(r: Run, now: number): number {
  const p = phaseOf(r);
  return p.minutes ? p.minutes * 60_000 - elapsed(r, now) : -elapsed(r, now);
}
export const isOpen = (r: Run) => phaseOf(r).minutes === 0;
export function pause(r: Run, now: number): Run { return r.since === null ? r : { ...r, spent: elapsed(r, now), since: null }; }
export function resume(r: Run, now: number): Run { return r.since !== null ? r : { ...r, since: now }; }
export function addMinutes(r: Run, minutes: number): Run {
  const phases = r.phases.map((p, i) => i === r.index && p.minutes ? { ...p, minutes: p.minutes + minutes } : p);
  return { ...r, phases };
}
/**
 * Moves to the next phase. Breaks start on their own; a focus phase after a break waits for you.
 * An open (Flowtime) focus earns a break of a fifth of the time worked, at least a minute.
 * Returns null when the plan is finished.
 */
export function advance(r: Run, now: number): Run | null {
  const current = phaseOf(r);
  if (current.minutes === 0 && current.kind === "focus") {
    const worked = elapsed(r, now) / 60_000;
    const rest = Math.max(1, Math.round(worked / 5));
    return { ...r, phases: [...r.phases.slice(0, r.index + 1), { kind: "break", minutes: rest }, { kind: "focus", minutes: 0 }], index: r.index + 1, since: now, spent: 0 };
  }
  if (r.index + 1 >= r.phases.length) return null;
  const next = r.phases[r.index + 1];
  return { ...r, index: r.index + 1, spent: 0, since: next.kind === "focus" ? null : now };
}

// ---------- Log ----------

export type Session = { day: string; minutes: number; intention: string; presetId: string; endedAt: number };

export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function todayStats(log: Session[], now: number) {
  const today = dayKey(now);
  const sessions = log.filter(s => s.day === today);
  return { minutes: Math.round(sessions.reduce((a, s) => a + s.minutes, 0)), sessions: sessions.length };
}

/** Days in a row, ending today or yesterday, with at least one focus session. */
export function streak(log: Session[], now: number): number {
  const days = new Set(log.map(s => s.day));
  const d = new Date(now); d.setHours(12, 0, 0, 0);
  if (!days.has(dayKey(d.getTime()))) d.setDate(d.getDate() - 1);
  let n = 0;
  while (days.has(dayKey(d.getTime()))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

/** "25:00", "1:05:09"; count-up phases pass a negative number. */
export function clockText(ms: number): string {
  const total = Math.max(0, Math.round(Math.abs(ms) / 1000));
  const h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), s = total % 60;
  const mm = String(m).padStart(2, "0"), ss = String(s).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
