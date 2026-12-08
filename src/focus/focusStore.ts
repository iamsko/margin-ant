// Saves the Focus room's settings, running timer and log in this window's storage,
// so a session carries on if you leave the room or restart the app.
import { useEffect, useState } from "react";
import type { Run, Session } from "./focusModel";
import type { FaceId } from "./TimerFaces";

export type Accent = "white" | "blue" | "amber" | "green" | "red";
export type Todo = { id: string; text: string; done: boolean };
export type FocusState = {
  face: FaceId;
  accent: Accent;
  presetId: string;
  /** Used by the custom rhythm. */
  custom: { focus: number; rest: number; rounds: number };
  goalMinutes: number;
  eyeBreaks: boolean;
  sound: boolean;
  pinned: string[];
  /** Older versions kept "parked thoughts"; they become to-dos. */
  thoughts?: Todo[];
  todos: Todo[];
  run: Run | null;
  log: Session[];
};

const KEY = "marginant.focus.v1";
const DEFAULTS: FocusState = {
  face: "standby", accent: "white", presetId: "pomodoro", custom: { focus: 45, rest: 10, rounds: 3 },
  goalMinutes: 240, eyeBreaks: true, sound: true, pinned: [], todos: [], run: null, log: [],
};

function load(): FocusState {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<FocusState>;
    const merged = { ...DEFAULTS, ...saved };
    if (!saved.todos && saved.thoughts?.length) merged.todos = saved.thoughts;
    delete merged.thoughts;
    // Sticky notes moved to their own store (see stickyStore.ts). Hand them over before
    // this state is saved again without them, whichever part of the room loads first.
    const old = (merged as { stickies?: unknown }).stickies;
    if (Array.isArray(old) && old.length && !localStorage.getItem("marginant.stickies.v1")) {
      localStorage.setItem("marginant.stickies.v1", JSON.stringify(old));
    }
    delete (merged as { stickies?: unknown }).stickies;
    return merged;
  } catch { return DEFAULTS; }
}

export function useFocusState() {
  const [state, setState] = useState(load);
  useEffect(() => {
    // Keep only the last 120 days of the log.
    const cutoff = Date.now() - 120 * 86_400_000;
    const trimmed = { ...state, log: state.log.filter(s => s.endedAt > cutoff) };
    try { localStorage.setItem(KEY, JSON.stringify(trimmed)); } catch { /* memory only */ }
  }, [state]);
  return [state, setState] as const;
}
