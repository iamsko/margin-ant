// Skill Tree: a skill at the centre and the steps around it, placed freely and checked off in any
// order, plus practice. Pure data only. The centre of the skill is at 0, 0.
import { CENTRE, CLEAR, COLUMN, ROW, snap, type Point } from "./skillGeometry.ts";

export type Step = {
  id: string; title: string;
  /** What it grows from; null for the skill itself. */
  parent: string | null;
  done: boolean; note: string;
  x: number; y: number;
  icon: string;
  /** Its place in the palette; null takes the colour of what it grows from. */
  color: number | null;
};
export type Practice = {
  id: string; day: string; minutes: number; what: string;
  /** When a Focus session ended, for practice counted from Focus. */
  focusAt: number | null;
};
export type Skill = {
  id: string; name: string; steps: Step[]; practice: Practice[];
  /** Extra lines between steps. */
  links: [string, string][];
  layout: number;
  /** Focus practice that was removed by hand, so it is not counted again. */
  ignored: number[];
};
export type SkillsDoc = { version: 1; skills: Skill[] };

/** The tint a plate takes once its step is known: plain unless another is picked; what follows it matches. */
export const TINTS = [
  { name: "Plain", color: "#3c3c41" }, { name: "Orange", color: "#4a2a17" }, { name: "Blue", color: "#14304d" },
  { name: "Green", color: "#29401b" }, { name: "Pink", color: "#4a2838" }, { name: "Violet", color: "#3a3149" },
];
/** How the steps are set out; trees from an older arrangement are set out once. */
const LAYOUT = 4;

export const emptySkill = (id: string, name: string): Skill => ({ id, name, steps: [], practice: [], links: [], ignored: [], layout: LAYOUT });

export function readSkills(raw: unknown): SkillsDoc {
  const d = (raw && typeof raw === "object" ? raw : {}) as Partial<SkillsDoc>;
  return { version: 1, skills: (Array.isArray(d.skills) ? d.skills : []).filter(s => s && typeof s.id === "string").map(s => {
    const steps = (Array.isArray(s.steps) ? s.steps : []).filter(x => x && typeof x.id === "string");
    const ids = new Set(steps.map(x => x.id));
    const placed = s.layout === LAYOUT && steps.every(x => Number.isFinite(x.x) && Number.isFinite(x.y));
    const skill: Skill = {
      id: s.id, name: String(s.name ?? ""), layout: LAYOUT, ignored: Array.isArray(s.ignored) ? s.ignored : [],
      steps: steps.map(x => ({
        id: x.id, title: String(x.title ?? ""), parent: x.parent && ids.has(x.parent) && x.parent !== x.id ? x.parent : null, done: x.done === true, note: String(x.note ?? ""),
        x: Number(x.x) || 0, y: Number(x.y) || 0, icon: String(x.icon ?? ""), color: typeof x.color === "number" ? x.color : null,
      })),
      links: (Array.isArray(s.links) ? s.links : []).filter(l => Array.isArray(l) && ids.has(l[0]) && ids.has(l[1]) && l[0] !== l[1]),
      practice: (Array.isArray(s.practice) ? s.practice : []).filter(p => p && p.minutes > 0).map(p => ({ ...p, focusAt: p.focusAt ?? null })),
    };
    // Trees from before steps had a place are laid out once.
    return placed ? skill : tidy(skill);
  }) };
}

export type StepState = "done" | "ready" | "far";
/** Known, next to something known (or the centre), or further out. Nothing is locked. */
export function stepState(s: Skill, step: Step): StepState {
  if (step.done) return "done";
  const parent = s.steps.find(x => x.id === step.parent);
  return !parent || parent.done || s.links.some(l => l.includes(step.id) && s.steps.some(x => x.done && l.includes(x.id))) ? "ready" : "far";
}
export const nextSteps = (s: Skill) => s.steps.filter(x => stepState(s, x) === "ready");
export const setDone = (s: Skill, id: string, done: boolean): Skill => ({ ...s, steps: s.steps.map(x => x.id === id ? { ...x, done } : x) });

/** Removes a step; what grew from it now grows from what came before. */
export function removeStep(s: Skill, id: string): Skill {
  const gone = s.steps.find(x => x.id === id);
  return !gone ? s : {
    ...s, steps: s.steps.filter(x => x.id !== id).map(x => x.parent === id ? { ...x, parent: gone.parent, color: x.color ?? (gone.parent === null ? colorIndex(s, gone) : null) } : x),
    links: s.links.filter(l => !l.includes(id)),
  };
}

/** A step and everything that grows from it. */
export function branch(s: Skill, id: string): Set<string> {
  const out = new Set([id]);
  let size = 0;
  while (size !== out.size) { size = out.size; for (const x of s.steps) if (x.parent && out.has(x.parent)) out.add(x.id); }
  return out;
}
export function colorIndex(s: Skill, step: Step): number {
  const seen = new Set<string>();
  let at: Step | undefined = step;
  while (at && !seen.has(at.id)) {
    if (at.color !== null) return ((at.color % TINTS.length) + TINTS.length) % TINTS.length;
    seen.add(at.id);
    const up: string | null = at.parent;
    at = up ? s.steps.find(x => x.id === up) : undefined;
  }
  return 0;
}

/** Draws a line between two steps, or takes it away again. A step on its own joins the tree. */
export function link(s: Skill, a: string, b: string): Skill {
  if (a === b) return s;
  const A = s.steps.find(x => x.id === a), B = s.steps.find(x => x.id === b);
  if (!A || !B || A.parent === b || B.parent === a) return s;
  const have = s.links.findIndex(l => l.includes(a) && l.includes(b));
  return { ...s, links: have >= 0 ? s.links.filter((_, i) => i !== have) : [...s.links, [a, b]] };
}

/** One step per line; a line indented further comes after the one above it. */
export function stepsFromOutline(text: string, parent: string | null, makeId: () => string): Step[] {
  const out: Step[] = [];
  const stack: { indent: number; id: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const title = line.replace(/^\s*(?:[-*•]\s|\d+[.)]\s)?\s*/, "").trim();
    if (!title) continue;
    const indent = /^\s*/.exec(line)![0].replace(/\t/g, "  ").length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const step: Step = { id: makeId(), title, parent: stack[stack.length - 1]?.id ?? parent, done: false, note: "", x: 0, y: 0, icon: "", color: null };
    out.push(step);
    stack.push({ indent, id: step.id });
  }
  return out;
}

// ---------- Places ----------

/** Sets the plates out in columns either side of the centre, each branch together, both sides about as tall. */
export function tidy(s: Skill): Skill {
  const kids = new Map<string | null, Step[]>();
  for (const x of s.steps) { if (!kids.has(x.parent)) kids.set(x.parent, []); kids.get(x.parent)!.push(x); }
  const seen = new Set<string>(), rows = new Map<string, number>();
  const count = (x: Step): number => {
    if (seen.has(x.id)) return 0;
    seen.add(x.id);
    const n = Math.max(1, (kids.get(x.id) ?? []).reduce((sum, k) => sum + count(k), 0));
    rows.set(x.id, n);
    return n;
  };
  const roots = [...(kids.get(null) ?? [])];
  roots.forEach(count);
  // Anything caught in a loop is treated as its own branch.
  for (const x of s.steps) if (!seen.has(x.id)) { roots.push(x); count(x); }
  const sides: { roots: Step[]; rows: number }[] = [{ roots: [], rows: 0 }, { roots: [], rows: 0 }];
  for (const r of roots) { const to = sides[0].rows <= sides[1].rows ? sides[0] : sides[1]; to.roots.push(r); to.rows += rows.get(r.id) ?? 1; }
  const at = new Map<string, Point>();
  sides.forEach((side, n) => {
    const way = n ? -1 : 1;
    // A little air between branches.
    const gap = ROW * .5, tall = side.rows * ROW + Math.max(0, side.roots.length - 1) * gap;
    let y = -tall / 2 + ROW / 2;
    const place = (x: Step, depth: number): number => {
      if (at.has(x.id)) return at.get(x.id)!.y;
      at.set(x.id, { x: 0, y });
      const ys: number[] = [];
      for (const k of kids.get(x.id) ?? []) if (!at.has(k.id)) ys.push(place(k, depth + 1));
      const own = ys.length ? (ys[0] + ys[ys.length - 1]) / 2 : y;
      if (!ys.length) y += ROW;
      at.set(x.id, { x: way * (CLEAR + 30 + depth * COLUMN), y: Math.round(own) });
      return own;
    };
    for (const r of side.roots) { place(r, 0); y += gap; }
  });
  return { ...s, layout: LAYOUT, steps: s.steps.map(x => ({ ...x, ...(at.get(x.id) ?? { x: 0, y: 0 }) })) };
}

/** A free place for a plate that follows another, as near to level with it as can be. */
export function openSpot(s: Skill, parent: Step | null): Point {
  const side = parent ? (parent.x < 0 ? -1 : 1) : s.steps.filter(x => x.parent === null && x.x >= 0).length <= s.steps.filter(x => x.parent === null && x.x < 0).length ? 1 : -1;
  const x = parent ? parent.x + side * COLUMN : side * (CLEAR + 30), y0 = parent?.y ?? 0;
  for (let n = 0; n < 200; n++) {
    const p = snap({ x, y: y0 + (n % 2 ? 1 : -1) * Math.ceil(n / 2) * ROW });
    if (s.steps.every(o => Math.abs(o.x - p.x) >= COLUMN - 40 || Math.abs(o.y - p.y) >= ROW - 8)) return p;
  }
  return snap({ x, y: y0 + CENTRE.h });
}
/** A skill built from what the helper sends: each step lists the steps it needs. The first need is what it grows from, the rest become lines. */
export function skillFromAi(name: string, nodes: { id: string; label: string; needs?: string[] }[], makeId: () => string): Skill {
  const ids = new Map(nodes.map(n => [n.id, makeId()]));
  const sk = emptySkill(makeId(), name.trim() || "New skill");
  const links: [string, string][] = [];
  const steps: Step[] = nodes.map(n => {
    const needs = (n.needs ?? []).filter(i => ids.has(i) && i !== n.id);
    for (const extra of needs.slice(1)) links.push([ids.get(extra)!, ids.get(n.id)!]);
    return { id: ids.get(n.id)!, title: n.label.trim(), parent: needs.length ? ids.get(needs[0])! : null, done: false, note: "", x: 0, y: 0, icon: "", color: null };
  });
  return tidy({ ...sk, steps, links });
}

/** Adds an outline, each step in a free spot. */
export function addOutline(s: Skill, text: string, parent: string | null, makeId: () => string): Skill {
  const fresh = stepsFromOutline(text, parent, makeId);
  if (!s.steps.length) return tidy({ ...s, steps: fresh });
  return fresh.reduce((sk, step) => ({ ...sk, steps: [...sk.steps, { ...step, ...openSpot(sk, sk.steps.find(x => x.id === step.parent) ?? null) }] }), s);
}

// ---------- Practice ----------

const words = (t: string) => ` ${t.toLocaleLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ").trim()} `;
/** Adds Focus sessions whose "What will you focus on?" names the skill. */
export function countFocus(s: Skill, sessions: readonly { day: string; minutes: number; intention: string; endedAt: number }[], makeId: () => string): Skill {
  const name = words(s.name);
  if (!name.trim()) return s;
  const have = new Set([...s.practice.map(p => p.focusAt), ...s.ignored]);
  const add = sessions.filter(x => x.minutes >= 1 && !have.has(x.endedAt) && words(x.intention ?? "").includes(name))
    .map((x): Practice => ({ id: makeId(), day: x.day, minutes: Math.round(x.minutes), what: x.intention, focusAt: x.endedAt }));
  return add.length ? { ...s, practice: [...s.practice, ...add] } : s;
}
export const practiced = (s: Skill, from = "") => s.practice.reduce((n, p) => p.day >= from ? n + p.minutes : n, 0);
export function hours(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
}
/** A hundred points for each known step and one for each minute practised; levels take longer as they go up. */
export function levelOf(s: Skill): { level: number; into: number } {
  const points = s.steps.filter(x => x.done).length * 100 + practiced(s);
  const level = Math.floor((1 + Math.sqrt(1 + points / 25)) / 2);
  const floor = 100 * level * (level - 1), next = 100 * level * (level + 1);
  return { level, into: (points - floor) / (next - floor) };
}
