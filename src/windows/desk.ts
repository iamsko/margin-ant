// Positions are normalized. The saved model never changes just because the host window got smaller.
export type Rect = { x: number; y: number; w: number; h: number };
export type Size = { width: number; height: number };
export type Choice = { kind: "room" | "note" | "book"; id: string } | null;
export type DeskWindow = { id: string; choice: Choice; rect: Rect; z: number; floating?: boolean; previous?: Rect };
export type Preset = 2 | 3 | 4 | "wide" | "right" | "rows" | "left-stack" | "right-stack";
export type Cuts = { x: number; y: number; x2: number };
export type Layout = { preset: Preset; order: string[]; cuts: Cuts };
export type Desk = { main: Rect; wins: DeskWindow[]; layout?: Layout; active?: string; zoom?: string };
export type Grip = "move" | "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export const MAIN = "main";
export const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };
export const EMPTY_DESK: Desk = { main: FULL, wins: [] };
export const MAX_WINDOWS = 12;
export const MIN_WIDTH = 334,
  MIN_HEIGHT = 264;
export const PRESETS: { id: Preset; label: string }[] = [
  { id: 2, label: "Side by side" },
  { id: "wide", label: "Wide left" },
  { id: "right", label: "Wide right" },
  { id: "rows", label: "Top and bottom" },
  { id: 3, label: "Three columns" },
  { id: "left-stack", label: "Stack left" },
  { id: "right-stack", label: "Stack right" },
  { id: 4, label: "Four corners" },
];
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
export const activeId = (d: Desk) => d.active ?? MAIN;
export const floatingRect = (k = 0): Rect => ({
  x: 0.22 + (k % 6) * 0.04,
  y: 0.09 + (k % 6) * 0.045,
  w: 0.48,
  h: 0.65,
});
export function fit(r: Rect, minW = 0.12, minH = 0.12): Rect {
  const w = clamp(r.w, minW, 1),
    h = clamp(r.h, minH, 1);
  return { x: clamp(r.x, 0, 1 - w), y: clamp(r.y, 0, 1 - h), w, h };
}
export const sameRect = (a: Rect, b: Rect) =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 1e-6;
export const defaults = (p: Preset): Cuts => ({
  x:
    p === "wide"
      ? 0.65
      : p === "right"
        ? 0.35
        : p === 3
          ? 1 / 3
          : p === "right-stack"
            ? 0.58
            : p === "left-stack"
              ? 0.42
              : 0.5,
  y: 0.5,
  x2: 2 / 3,
});

export function presetTiles(p: Preset, { x, y, x2 } = defaults(p)): Rect[] {
  const left = { ...FULL, w: x },
    right = { ...FULL, x, w: 1 - x };
  const stack = (r: Rect) => [
    { ...r, h: y },
    { ...r, y, h: 1 - y },
  ];
  switch (p) {
    case 3:
      return [left, { ...FULL, x, w: x2 - x }, { ...FULL, x: x2, w: x2 === 2 / 3 ? 1 / 3 : 1 - x2 }];
    case 4:
      return [stack(left)[0], stack(right)[0], stack(left)[1], stack(right)[1]];
    case "rows":
      return stack(FULL);
    case "left-stack":
      return [...stack(left), right];
    case "right-stack":
      return [left, ...stack(right)];
    default:
      return [left, right];
  }
}

export type Divider = { axis: keyof Cuts; start: number; end: number; min: number; max: number };
export function limits(size: Size) {
  return {
    w: Math.min(1, MIN_WIDTH / Math.max(1, size.width)),
    h: Math.min(1, MIN_HEIGHT / Math.max(1, size.height)),
  };
}
export function needsTabs(p: Preset, size: Size) {
  const cols = p === 3 ? 3 : p === "rows" ? 1 : 2;
  const rows = p === 4 || p === "rows" || p === "left-stack" || p === "right-stack" ? 2 : 1;
  return size.width < cols * MIN_WIDTH || size.height < rows * MIN_HEIGHT;
}
function bounded(p: Preset, c: Cuts, w: number, h: number): Cuts {
  const x = clamp(c.x, w, 1 - (p === 3 ? 2 * w : w));
  return { x, x2: p === 3 ? clamp(c.x2, x + w, 1 - w) : 2 / 3, y: clamp(c.y, h, 1 - h) };
}
export function dividers(p: Preset, c: Cuts, size: Size): Divider[] {
  const { w, h } = limits(size);
  const result: Divider[] = [];
  if (p !== "rows") result.push({ axis: "x", start: 0, end: 1, min: w, max: (p === 3 ? c.x2 : 1) - w });
  if (p === 3) result.push({ axis: "x2", start: 0, end: 1, min: c.x + w, max: 1 - w });
  if (p === 4 || p === "rows" || p === "left-stack" || p === "right-stack")
    result.push({
      axis: "y",
      start: p === "right-stack" ? c.x : 0,
      end: p === "left-stack" ? c.x : 1,
      min: h,
      max: 1 - h,
    });
  return result;
}

let seq = 0;
export const newWindowId = () => "w" + Date.now().toString(36) + (seq++).toString(36);
export function addWindow(d: Desk, choice: Choice = null, id = newWindowId()): Desk {
  if (d.wins.length >= MAX_WINDOWS) return d;
  return {
    ...d,
    zoom: undefined,
    active: id,
    wins: [...d.wins, { id, choice, rect: floatingRect(d.wins.length), z: d.wins.length + 1, floating: true }],
  };
}
function tile(d: Desk, layout: Layout): Desk {
  const tiles = presetTiles(layout.preset, layout.cuts);
  const rect = (id: string) => tiles[layout.order.indexOf(id)];
  return {
    ...d,
    layout,
    main: rect(MAIN) ?? FULL,
    wins: d.wins.map((win) => {
      const r = rect(win.id);
      if (!r) return win;
      const previous = win.previous ?? (win.floating && !d.layout?.order.includes(win.id) ? win.rect : undefined);
      return { ...win, rect: r, floating: false, previous };
    }),
  };
}

/** Moving between presets keeps populated panes mounted. Surplus panes remain available in the strip. */
export function applyPreset(d: Desk, preset: Preset, slot?: number, target = activeId(d)): Desk {
  const n = presetTiles(preset).length;
  const existing = new Set(d.wins.map((w) => w.id));
  let next = d;
  while (next.wins.length < n - 1) next = addWindow(next);
  const order = [...new Set([...(d.layout?.order ?? []), MAIN, ...next.wins.map((w) => w.id)])];
  const index = order.indexOf(target);
  if (index >= 0 && (slot !== undefined || index >= n)) {
    const to = clamp(slot ?? n - 1, 0, n - 1);
    [order[to], order[index]] = [order[index], order[to]];
  }
  const ids = order.slice(0, n);
  const kept = next.wins.filter((w) => ids.includes(w.id) || w.choice);
  const orderZ = [...kept].sort((a, b) => a.z - b.z);
  return tile(
    {
      ...next,
      active: ids.includes(target) ? target : ids[0],
      zoom: undefined,
      wins: kept.map((w) => ({
        ...w,
        z: orderZ.indexOf(w) + 1,
        floating: false,
        previous: w.previous ?? (existing.has(w.id) && w.floating ? w.rect : undefined),
      })),
    },
    { preset, order: ids, cuts: defaults(preset) },
  );
}
export function freeLayout(d: Desk): Desk {
  return {
    main: FULL,
    active: activeId(d),
    wins: d.wins.map((win, i) => ({
      ...win,
      floating: true,
      previous: undefined,
      rect: win.previous ?? (sameRect(win.rect, FULL) ? floatingRect(i) : win.rect),
    })),
  };
}
export function swap(d: Desk, a: string, b: string): Desk {
  if (!d.layout || a === b) return d;
  const order = d.layout.order.map((id) => (id === a ? b : id === b ? a : id));
  return tile({ ...d, active: a, zoom: undefined }, { ...d.layout, order });
}
export function raise(d: Desk, id: string): Desk {
  if (id === MAIN || d.layout?.order.includes(id)) return activeId(d) === id ? d : { ...d, active: id };
  const win = d.wins.find((w) => w.id === id);
  if (!win) return d;
  const order = [...d.wins]
    .sort((a, b) => a.z - b.z)
    .filter((w) => w !== win)
    .concat(win);
  if (activeId(d) === id && win.z === order.length) return d;
  return { ...d, active: id, wins: d.wins.map((w) => ({ ...w, z: order.indexOf(w) + 1 })) };
}
export function activate(d: Desk, id: string): Desk {
  const zoom = d.zoom ? id : undefined;
  const l = d.layout;
  const parked = l && !l.order.includes(id) && !d.wins.find((w) => w.id === id)?.floating;
  if (parked) {
    const replace =
      l.order.includes(activeId(d)) && activeId(d) !== MAIN
        ? activeId(d)
        : [...l.order].reverse().find((x) => x !== MAIN)!;
    return { ...swap(d, id, replace), zoom };
  }
  return { ...raise(d, id), zoom };
}
export const maximize = (d: Desk, id: string): Desk => ({
  ...activate(d, id),
  zoom: d.zoom === id ? undefined : id,
});

function removeFromGrid(d: Desk, id: string): Desk {
  const l = d.layout;
  if (!l?.order.includes(id)) return d;
  const order = l.order.filter((i) => i !== id);
  const other = [MAIN, ...d.wins.filter((w) => !w.floating).map((w) => w.id)].find(
    (i) => i !== id && !order.includes(i),
  );
  if (other) order.push(other);
  if (order.length < 2) return freeLayout(d);
  const preset = order.length === l.order.length ? l.preset : order.length === 3 ? "right-stack" : 2;
  return tile(d, { preset, order, cuts: preset === l.preset ? l.cuts : defaults(preset) });
}
export function closeWindow(d: Desk, id: string): Desk {
  const removed = d.wins.find((w) => w.id === id);
  if (!removed) return d;
  const wins = d.wins.filter((w) => w.id !== id).map((w) => (w.z > removed.z ? { ...w, z: w.z - 1 } : w));
  if (!wins.length) return EMPTY_DESK;
  const next = removeFromGrid({ ...d, wins, zoom: d.zoom === id ? undefined : d.zoom }, id);
  return raise(next, activeId(d) === id ? (next.layout?.order[0] ?? MAIN) : activeId(d));
}
export function floatWindow(d: Desk, id: string): Desk {
  const w = d.wins.find((w) => w.id === id);
  if (!w) return d;
  const next = removeFromGrid({ ...d, zoom: undefined }, id);
  return raise(
    {
      ...next,
      wins: next.wins.map((x) =>
        x.id === id ? { ...x, floating: true, rect: w.previous ?? floatingRect(), previous: undefined } : x,
      ),
    },
    id,
  );
}
export const setRect = (d: Desk, id: string, rect: Rect): Desk => ({
  ...d,
  wins: d.wins.map((w) => (w.id === id ? { ...w, rect: fit(rect) } : w)),
});
export const setChoice = (d: Desk, id: string, choice: Choice): Desk => ({
  ...d,
  wins: d.wins.map((w) => (w.id === id ? { ...w, choice } : w)),
});

/** Resolve against the current viewport without overwriting the user's divider ratios or floating sizes. */
export function displayDesk(d: Desk, size: Size) {
  const min = limits(size);
  const compact =
    !!d.wins.length &&
    (d.layout ? needsTabs(d.layout.preset, size) : size.width < MIN_WIDTH + 96 || size.height < MIN_HEIGHT + 48);
  const solo = d.zoom || (compact ? activeId(d) : undefined);
  const l = d.layout;
  const view = l && !compact ? tile(d, { ...l, cuts: bounded(l.preset, l.cuts, min.w, min.h) }) : d;
  function rect(id: string): Rect | null {
    if (solo) return id === solo ? FULL : null;
    if (l && !l.order.includes(id) && !view.wins.find((w) => w.id === id)?.floating) return null;
    if (id === MAIN) return view.main;
    const r = view.wins.find((w) => w.id === id)!.rect;
    return l?.order.includes(id) ? r : fit(r, min.w, min.h);
  }
  return { compact, solo, rect, layout: solo ? undefined : view.layout };
}
export function resizeDivider(d: Desk, size: Size, axis: keyof Cuts, value: number): Desk {
  const l = displayDesk(d, size).layout;
  if (!l) return d;
  const grip = dividers(l.preset, l.cuts, size).find((g) => g.axis === axis);
  if (!grip) return d;
  const original = d.layout!.cuts;
  const cuts = { ...original, [axis]: clamp(value, grip.min, grip.max) };
  // Only adjust the neighboring cut when the user has moved past its saved position.
  if (l.preset === 3 && cuts.x2 - cuts.x < 0.08) {
    if (axis === "x") cuts.x2 = l.cuts.x2;
    else cuts.x = l.cuts.x;
  }
  return tile(d, { ...l, cuts });
}

export function snapAt(px: number, py: number, edge = 0.012, edgeY = edge): Rect | null {
  const left = px <= edge,
    right = px >= 1 - edge,
    top = py <= edgeY,
    bottom = py >= 1 - edgeY;
  if ((left || right) && (top || bottom)) return { x: left ? 0 : 0.5, y: top ? 0 : 0.5, w: 0.5, h: 0.5 };
  if (top) return FULL;
  if (left || right) return { x: left ? 0 : 0.5, y: 0, w: 0.5, h: 1 };
  if (bottom) return { x: 0, y: 0.5, w: 1, h: 0.5 };
  return null;
}
export function snapWindow(d: Desk, id: string, r: Rect): Desk {
  if (sameRect(r, FULL)) return { ...raise(d, id), zoom: id };
  if (r.w === 1) return applyPreset(d, "rows", 1, id);
  if (r.h === 1) return applyPreset(d, 2, r.x > 0 ? 1 : 0, id);
  return applyPreset(d, 4, (r.y > 0 ? 2 : 0) + (r.x > 0 ? 1 : 0), id);
}
export function dragRect(start: Rect, grip: Grip, dx: number, dy: number, minW = 0.12, minH = 0.12): Rect {
  if (grip === "move") return fit({ ...start, x: start.x + dx, y: start.y + dy }, minW, minH);
  let { x, y, w, h } = start;
  const right = x + w,
    bottom = y + h;
  if (grip.includes("e")) w = clamp(w + dx, minW, 1 - x);
  if (grip.includes("s")) h = clamp(h + dy, minH, 1 - y);
  if (grip.includes("w")) {
    x = clamp(x + dx, 0, right - minW);
    w = right - x;
  }
  if (grip.includes("n")) {
    y = clamp(y + dy, 0, bottom - minH);
    h = bottom - y;
  }
  return { x, y, w, h };
}

function readRect(v: unknown, d: Rect): Rect {
  const r = v as Partial<Rect> | null;
  return r && typeof r === "object"
    ? fit({ x: num(r.x, d.x), y: num(r.y, d.y), w: num(r.w, d.w), h: num(r.h, d.h) })
    : d;
}
function readChoice(v: unknown): Choice {
  const c = v as { kind?: unknown; id?: unknown } | null;
  return c &&
    (c.kind === "room" || c.kind === "note" || c.kind === "book") &&
    typeof c.id === "string" &&
    c.id &&
    c.id.length <= 256
    ? { kind: c.kind, id: c.id }
    : null;
}
export function parseDesk(raw: string | null): Desk {
  try {
    const data = JSON.parse(raw ?? "");
    if (!Array.isArray(data?.wins)) return EMPTY_DESK;
    const ids = new Set([MAIN]);
    const wins: DeskWindow[] = [];
    for (const o of data.wins.slice(0, MAX_WINDOWS)) {
      if (!o || typeof o !== "object" || Array.isArray(o)) continue;
      const id = typeof o.id === "string" && /^[\w-]{1,100}$/.test(o.id) && !ids.has(o.id) ? o.id : newWindowId();
      ids.add(id);
      wins.push({
        id,
        choice: readChoice(o.choice),
        rect: readRect(o.rect, floatingRect(wins.length)),
        z: num(o.z, wins.length + 1),
        previous: o.previous ? readRect(o.previous, floatingRect()) : undefined,
        floating: o.floating === true,
      });
    }
    if (!wins.length) return EMPTY_DESK;
    const sorted = [...wins].sort((a, b) => a.z - b.z);
    wins.forEach((w) => {
      w.z = sorted.indexOf(w) + 1;
    });
    const active = ids.has(data.zoom) ? data.zoom : ids.has(data.active) ? data.active : MAIN;
    const base: Desk = { wins, main: FULL, active, zoom: ids.has(data.zoom) ? data.zoom : undefined };
    const l = data.layout;
    if (
      l &&
      PRESETS.some((p) => p.id === l.preset) &&
      Array.isArray(l.order) &&
      l.order.length === presetTiles(l.preset).length &&
      l.order.every((id: string) => ids.has(id)) &&
      new Set(l.order).size === l.order.length
    ) {
      const p = defaults(l.preset);
      const cuts = bounded(
        l.preset,
        { x: num(l.cuts?.x, p.x), y: num(l.cuts?.y, p.y), x2: num(l.cuts?.x2, p.x2) },
        0.08,
        0.08,
      );
      return activate(tile({ ...base, layout: l }, { preset: l.preset, order: l.order, cuts }), active);
    }
    // Recognize legacy layouts by the main pane. Keep any adjusted floating rectangles on restore.
    const main = readRect(data.main, FULL);
    if (!l && !sameRect(main, FULL)) {
      const p = ([2, 3, 4] as const).find((n) => sameRect(main, presetTiles(n)[0]));
      if (p && wins.length >= p - 1) return applyPreset(base, p);
    }
    return { ...base, wins: wins.map((w) => ({ ...w, floating: true })) };
  } catch {
    return EMPTY_DESK;
  }
}
