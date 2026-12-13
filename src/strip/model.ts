// The strip at the top of a space: a short list of priorities and a row of sticky notes. Plain data and pure changes,
// so it can be tested without a screen. Each space keeps its own.

export type Tone = "yellow" | "green" | "blue" | "grey" | "pink";
/** The order new notes take turns in. Pink came last, so older strips keep their turn order. */
export const TONES: Tone[] = ["yellow", "green", "blue", "grey", "pink"];

export interface Todo { id: string; text: string; done: boolean }
export interface Sticky { id: string; text: string; tone: Tone }
export interface Strip { todos: Todo[]; stickies: Sticky[]; folded: boolean }

/** The top priorities are few on purpose. */
export const MAX_TODOS = 3;
export const MAX_STICKIES = 30;
export const MAX_TEXT = 140;

export const emptyStrip = (): Strip => ({ todos: [], stickies: [], folded: false });

/** The name of the file in the data folder that holds one space's strip. Names may only use a-z, 0-9, _ and -. */
export const stripStoreName = (spaceId: string): string => `strip-${spaceId.toLowerCase().replace(/[^a-z0-9_-]/g, "") || "none"}`;

const clean = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, MAX_TEXT) : "");
const isTone = (v: unknown): v is Tone => TONES.includes(v as Tone);

/** A strip from whatever was saved, keeping what is valid and dropping the rest. */
export function parseStrip(raw: string | null): Strip {
  if (!raw) return emptyStrip();
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return emptyStrip(); }
  if (!data || typeof data !== "object") return emptyStrip();
  const d = data as Record<string, unknown>;
  const seen = new Set<string>();
  const unique = (id: unknown): string | null => (typeof id === "string" && id && !seen.has(id) ? (seen.add(id), id) : null);
  const todos: Todo[] = [];
  for (const t of Array.isArray(d.todos) ? d.todos : []) {
    const o = t as Record<string, unknown>, id = unique(o?.id), text = clean(o?.text);
    if (id && text && todos.length < MAX_TODOS) todos.push({ id, text, done: o.done === true });
  }
  const stickies: Sticky[] = [];
  for (const s of Array.isArray(d.stickies) ? d.stickies : []) {
    const o = s as Record<string, unknown>, id = unique(o?.id), text = clean(o?.text);
    if (id && text && stickies.length < MAX_STICKIES) stickies.push({ id, text, tone: isTone(o.tone) ? o.tone : "yellow" });
  }
  return { todos, stickies, folded: d.folded === true };
}

// ---- priorities ----------------------------------------------------------------------------------------

export const canAddTodo = (s: Strip): boolean => s.todos.length < MAX_TODOS;

export function addTodo(s: Strip, text: string, id: string): Strip {
  const t = clean(text);
  return t && canAddTodo(s) ? { ...s, todos: [...s.todos, { id, text: t, done: false }] } : s;
}
export const toggleTodo = (s: Strip, id: string): Strip => ({ ...s, todos: s.todos.map(t => (t.id === id ? { ...t, done: !t.done } : t)) });
/** An empty edit removes the priority. */
export function editTodo(s: Strip, id: string, text: string): Strip {
  const t = clean(text);
  return t ? { ...s, todos: s.todos.map(x => (x.id === id ? { ...x, text: t } : x)) } : removeTodo(s, id);
}
export const removeTodo = (s: Strip, id: string): Strip => ({ ...s, todos: s.todos.filter(t => t.id !== id) });
export const clearDone = (s: Strip): Strip => (s.todos.some(t => t.done) ? { ...s, todos: s.todos.filter(t => !t.done) } : s);

// ---- sticky notes --------------------------------------------------------------------------------------

/** The next tone in turn, so a new note differs from the last. */
export const nextTone = (tone: Tone): Tone => TONES[(TONES.indexOf(tone) + 1) % TONES.length];

export function addSticky(s: Strip, text: string, id: string, tone?: Tone): Strip {
  const t = clean(text);
  if (!t || s.stickies.length >= MAX_STICKIES) return s;
  const last = s.stickies[s.stickies.length - 1];
  return { ...s, stickies: [...s.stickies, { id, text: t, tone: tone ?? (last ? nextTone(last.tone) : "yellow") }] };
}
/** An empty edit removes the note. */
export function editSticky(s: Strip, id: string, text: string): Strip {
  const t = clean(text);
  return t ? { ...s, stickies: s.stickies.map(x => (x.id === id ? { ...x, text: t } : x)) } : removeSticky(s, id);
}
export const toneSticky = (s: Strip, id: string, tone?: Tone): Strip => ({ ...s, stickies: s.stickies.map(x => (x.id === id ? { ...x, tone: tone ?? nextTone(x.tone) } : x)) });
export const removeSticky = (s: Strip, id: string): Strip => ({ ...s, stickies: s.stickies.filter(x => x.id !== id) });

/** A small lean for a note, from -1.5 to 1.5 degrees, worked out from its id so it stays put between renders. */
export function tiltFor(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return Math.round((((h >>> 0) % 1000) / 999 * 3 - 1.5) * 100) / 100;
}

/** Moves one note to sit where another is. */
export function moveSticky(s: Strip, id: string, before: string): Strip {
  const from = s.stickies.findIndex(x => x.id === id), to = s.stickies.findIndex(x => x.id === before);
  if (from < 0 || to < 0 || from === to) return s;
  const list = s.stickies.slice(), [item] = list.splice(from, 1);
  list.splice(to, 0, item);
  return { ...s, stickies: list };
}

export const setFolded = (s: Strip, folded: boolean): Strip => (s.folded === folded ? s : { ...s, folded });

/** True when there is nothing on the strip. */
export const isEmpty = (s: Strip): boolean => !s.todos.length && !s.stickies.length;
