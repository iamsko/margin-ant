import { usePaneKeys } from "../windows/paneScope";
// The Skill Tree: plates with branches of silver between them. The Scene paints the surface;
// this holds the words, the pointer and the one loop that moves plates, branches, lamp and view together.
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type Ref } from "react";
import { TINTS, branch, colorIndex, stepState, type Skill, type Step } from "./skillsModel";
import { CENTRE, HEAD, STEP, bough, follow, girth, pathOf, sideOf, slide, snap, wrapTitle, type Point } from "./skillGeometry";
import { sharedScene, type Channel, type Plate, type Scene } from "./skillScene";

export const CORE = "core";
type Camera = { x: number; y: number; z: number };
export type CanvasHandle = { fit: () => void; zoom: (by: number) => void; show: (id: string) => void };

type Drag =
  | { kind: "pan"; x0: number; y0: number; cam: Camera; vx: number; vy: number; last: Point; t: number; moved: boolean }
  | { kind: "node"; id: string; x0: number; y0: number; start: Map<string, Point>; moved: boolean }
  | { kind: "grow"; id: string; x0: number; y0: number; moved: boolean; over: string | null; at: Point | null };

const FACES = TINTS.map(t => rgb(t.color)), CENTRE_FACE = rgb("#1b1b1d");
function rgb(hex: string): [number, number, number] { return [1, 3, 5].map(i => Math.pow(parseInt(hex.slice(i, i + 2), 16) / 255, 2.2)) as [number, number, number]; }
/** A value that eases towards where it should be. */
type Ease = { done: number; lift: number; picked: number; near: number; fill: number };
/** What the loop needs to know about each step, worked out once for each change rather than every frame. */
type Fact = { step: Step; up: string; head: boolean; lit: boolean; near: number; face: [number, number, number]; girth: number };
function factsOf(sk: Skill): Fact[] {
  const byId = new Map(sk.steps.map(x => [x.id, x])), grows = new Map<string, number>(), seen = new Set<string>();
  for (const x of sk.steps) { let up: Step | undefined = x, n = 0; while (up && n++ < 60) { grows.set(up.id, (grows.get(up.id) ?? 0) + 1); up = up.parent ? byId.get(up.parent) : undefined; } }
  // Parents first, so a new plate always has somewhere to slide out from.
  const out: Fact[] = [];
  const put = (x: Step) => {
    if (seen.has(x.id)) return;
    seen.add(x.id);
    const up = x.parent ? byId.get(x.parent) : undefined;
    if (up) put(up);
    out.push({ step: x, up: up ? up.id : CORE, head: x.parent === null, lit: x.done && (!up || up.done), near: stepState(sk, x) === "far" ? 0 : 1, face: FACES[colorIndex(sk, x)], girth: girth(grows.get(x.id) ?? 1) });
  };
  sk.steps.forEach(put);
  return out;
}

export function SkillCanvas({ skill, selected, onSelect, onMove, onGrow, onLink, onToggle, onAddAt, ref }: {
  skill: Skill; selected: string | null; ref?: Ref<CanvasHandle>;
  onSelect: (id: string | null) => void;
  onMove: (to: Map<string, Point>) => void;
  onGrow: (parent: string | null, at: Point | null) => void;
  onLink: (a: string, b: string) => void;
  onToggle: (id: string) => void;
  onAddAt: (at: Point) => void;
}) {
  const ownsKeys = usePaneKeys();
  const svg = useRef<SVGSVGElement>(null);
  const world = useRef<SVGGElement>(null);
  const ghost = useRef<SVGGElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const size = useRef({ width: 0, height: 0 });
  const followFit = useRef(true);
  const scene = useRef<Scene | null>(null);
  const eased = useRef(new Map<string, Ease>());
  const lamp = useRef<Point | null>(null);
  const lampTo = useRef<Point | null>(null);
  const hover = useRef<string | null>(null);
  const [flat, setFlat] = useState(false);
  const nodes = useRef(new Map<string, SVGGElement>());
  const lines = useRef(new Map<string, SVGPathElement>());
  const shown = useRef(new Map<string, Point>());
  const cam = useRef<Camera>({ x: 0, y: 0, z: 1 });
  const want = useRef<Camera>({ x: 0, y: 0, z: 1 });
  const drag = useRef<Drag | null>(null);
  const held = useRef(new Map<string, Point>());
  /** Where each plate's words were last put, so they are only touched when they move. */
  const placed = useRef(new WeakMap<Element, Point>());
  const view = useRef("");
  const frame = useRef(0);
  const clock = useRef(0);
  const [mode, setMode] = useState<Drag["kind"] | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [intro, setIntro] = useState(true);
  const live = useRef(skill); live.current = skill;
  const facts = useRef<{ of: Skill; list: Fact[]; heads: Set<string> } | null>(null);
  const know = () => {
    const f = facts.current;
    if (f && f.of === live.current) return f;
    const list = factsOf(live.current);
    return facts.current = { of: live.current, list, heads: new Set(list.filter(x => x.head).map(x => x.step.id)) };
  };
  const chosen = useRef(selected); chosen.current = selected;
  const joining = useRef<string | null>(null);
  const calm = useRef(matchMedia("(prefers-reduced-motion: reduce)").matches);

  // ---------- The one loop ----------
  const step = useRef<(jump?: boolean) => boolean>(() => false);
  step.current = (jump = false) => {
    let moving = false;
    // The same speed on any screen: what matters is the time since the last frame.
    const now = performance.now(), dt = Math.min(64, Math.max(1, now - clock.current));
    clock.current = now;
    const c = cam.current, w = want.current, k = jump || calm.current ? 1 : 1 - Math.exp(-dt / 80), quick = 1 - Math.exp(-dt / 30);
    c.x += (w.x - c.x) * k; c.y += (w.y - c.y) * k; c.z += (w.z - c.z) * k;
    if (Math.abs(w.x - c.x) > .2 || Math.abs(w.y - c.y) > .2 || Math.abs(w.z - c.z) > .0006) moving = true;
    else Object.assign(c, w);
    const seen = `translate(${c.x.toFixed(2)} ${c.y.toFixed(2)}) scale(${c.z.toFixed(4)})`;
    if (seen !== view.current || !world.current?.hasAttribute("transform")) { view.current = seen; world.current?.setAttribute("transform", seen); }
    const { list } = know();
    for (const { step: s } of list) {
      const to = held.current.get(s.id) ?? s;
      let p = shown.current.get(s.id);
      if (!p) {
        // A new plate slides out from under the one it follows.
        const from = s.parent ? shown.current.get(s.parent) : null;
        p = jump ? { x: to.x, y: to.y } : from ? { ...from } : { x: sideOf(s) * 30, y: s.y * .4 };
        shown.current.set(s.id, p);
      }
      // What is in the hand stays under the pointer; the rest of its branch trails it.
      const kk = held.current.has(s.id) ? (drag.current?.kind === "node" && drag.current.id === s.id ? 1 : quick) : k;
      p.x += (to.x - p.x) * kk; p.y += (to.y - p.y) * kk;
      if (Math.abs(to.x - p.x) > .1 || Math.abs(to.y - p.y) > .1) moving = true; else { p.x = to.x; p.y = to.y; }
      const el = nodes.current.get(s.id);
      if (el) {
        const at = placed.current.get(el);
        if (!at || at.x !== p.x || at.y !== p.y) { el.setAttribute("transform", `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)})`); placed.current.set(el, { x: p.x, y: p.y }); }
      }
    }
    if (shown.current.size > list.length) { const ids = new Set(list.map(f => f.step.id)); for (const id of shown.current.keys()) if (!ids.has(id)) { shown.current.delete(id); eased.current.delete(id); } }
    for (const el of lines.current.values()) {
      const p = pathFor(el.dataset.a!, el.dataset.b!);
      if (p) el.setAttribute("d", pathOf(p));
    }
    if (draw(dt, jump)) moving = true;
    return moving;
  };
  const widthOf = (id: string) => id === CORE ? CENTRE.w : know().heads.has(id) ? HEAD.w : STEP.w;
  /** Branches already worked out, kept until one of their ends moves. */
  const bent = useRef(new Map<string, { k: number[]; points: Point[] }>());
  function pathFor(a: string, b: string): Point[] | null {
    const to = shown.current.get(b), from = a === CORE ? null : shown.current.get(a);
    if (!to || (a !== CORE && !from)) return null;
    const key = `${a}>${b}`, k = [from?.x ?? 0, from?.y ?? 0, to.x, to.y, widthOf(a), widthOf(b)], had = bent.current.get(key);
    if (had && had.k.every((v, i) => v === k[i])) return had.points;
    const points = bough(from ?? null, k[4], to, k[5]);
    if (bent.current.size > 600) bent.current.clear();
    bent.current.set(key, { k, points });
    return points;
  }
  /** Eases every plate and branch, then paints them. True while anything is still changing. */
  function draw(dt: number, jump: boolean): boolean {
    const box = size.current;
    if (!box.width) return false;
    let moving = false;
    const c = cam.current, sk = live.current, still = jump || calm.current;
    const to = lampTo.current ?? { x: box.width * .42, y: box.height * .2 };
    const at = lamp.current ??= { ...to };
    const kl = calm.current ? 1 : 1 - Math.exp(-dt / 260);
    at.x += (to.x - at.x) * kl; at.y += (to.y - at.y) * kl;
    if (Math.abs(to.x - at.x) > .5 || Math.abs(to.y - at.y) > .5) moving = true;
    const ease = (now: number, goal: number, ms: number) => { if (still || Math.abs(goal - now) < .003) return goal; moving = true; return now + (goal - now) * (1 - Math.exp(-dt / ms)); };
    // Silver runs on at a steady pace rather than easing off.
    const flow = (now: number, goal: number, ms: number) => { if (still || Math.abs(goal - now) < .004) return goal; moving = true; return goal > now ? Math.min(goal, now + dt / ms) : Math.max(goal, now - dt / (ms * .5)); };
    const { list } = know();
    const get = (id: string): Ease => { let e = eased.current.get(id); if (!e) { e = { done: 0, lift: 0, picked: 0, near: 0, fill: 0 }; eased.current.set(id, e); } return e; };
    const plates: Plate[] = [], channels: Channel[] = [];
    const share = list.length ? list.reduce((n, f) => n + (f.step.done ? 1 : 0), 0) / list.length : 0;
    const core = get(CORE);
    core.fill = ease(core.fill, share, 320); core.lift = ease(core.lift, hover.current === CORE ? 1 : 0, 90); core.picked = ease(core.picked, chosen.current === CORE ? 1 : 0, 70);
    for (const f of list) {
      const x = f.step, e = get(x.id), p = shown.current.get(x.id)!;
      e.fill = flow(e.fill, f.lit ? 1 : 0, 620);
      // The plate takes its tint as the silver arrives; on its own it takes it at once.
      e.done = ease(e.done, x.done && (!f.lit || e.fill > .72) ? 1 : 0, 150);
      e.near = ease(e.near, f.near, 240);
      e.lift = ease(e.lift, held.current.has(x.id) ? 1 : hover.current === x.id || joining.current === x.id ? .7 : 0, 80);
      e.picked = ease(e.picked, chosen.current === x.id || joining.current === x.id ? 1 : 0, 70);
      const kind = f.head ? HEAD : STEP;
      plates.push({ x: p.x, y: p.y, w: kind.w, h: kind.h, notch: kind.notch, done: e.done, lift: e.lift, picked: e.picked, near: e.near, share: -1, face: f.face });
      const way = pathFor(f.up, x.id);
      if (way) channels.push({ points: way, w0: f.girth, w1: Math.max(2.4, f.girth * .82), fill: e.fill, near: e.near, faint: false });
    }
    const done = new Set(list.filter(f => f.step.done).map(f => f.step.id));
    for (const [a, b] of sk.links) {
      const e = get(`l${a}|${b}`), way = pathFor(a, b);
      e.fill = flow(e.fill, done.has(a) && done.has(b) ? 1 : 0, 700);
      if (way) channels.push({ points: way, w0: 2, w1: 2, fill: e.fill, near: .4, faint: true });
    }
    plates.push({ x: 0, y: 0, ...CENTRE, done: 1, lift: core.lift * .6, picked: core.picked, near: 1, share: core.fill, face: CENTRE_FACE });
    scene.current?.draw({ ...c, width: box.width, height: box.height, dpr: Math.min(2, window.devicePixelRatio || 1), lamp: { x: (at.x - c.x) / c.z, y: (at.y - c.y) / c.z } }, plates, channels);
    return moving;
  }
  const run = () => {
    if (frame.current) return;
    clock.current = performance.now() - 16;
    const tick = () => { frame.current = step.current() ? requestAnimationFrame(tick) : 0; };
    frame.current = requestAnimationFrame(tick);
  };
  // Stopping the loop also says it has stopped, or it would never start again.
  useLayoutEffect(() => () => { cancelAnimationFrame(frame.current); frame.current = 0; }, []);
  useLayoutEffect(() => {
    const home = stage.current!, drawn = sharedScene();
    scene.current = drawn;
    setFlat(!drawn?.ok);
    if (drawn) { home.prepend(drawn.canvas); drawn.onChange = ok => { setFlat(!ok); run(); }; }
    const measure = () => {
      const b = home.getBoundingClientRect(), was = size.current;
      // A background tab has no usable dimensions. Keep the last real view.
      if (!b.width || !b.height) return;
      size.current = { width: b.width, height: b.height };
      if (was.width !== b.width || was.height !== b.height) {
        if (followFit.current) {
          want.current = fitted();
          cam.current = { ...want.current };
        } else {
          // A manually zoomed or panned tree retains its center and scale.
          const dx = (b.width - was.width) / 2, dy = (b.height - was.height) / 2;
          for (const c of [cam.current, want.current]) { c.x += dx; c.y += dy; }
        }
        clock.current = performance.now(); step.current();
      }
      run();
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(home);
    return () => { ro.disconnect(); if (drawn) { drawn.onChange = () => {}; if (drawn.canvas.parentNode === home) drawn.canvas.remove(); } scene.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- The view ----------
  function fitted(): Camera {
    const box = size.current;
    let x0 = -CENTRE.w / 2, x1 = CENTRE.w / 2, y0 = -CENTRE.h / 2, y1 = CENTRE.h / 2;
    for (const s of live.current.steps) {
      x0 = Math.min(x0, s.x - HEAD.w / 2); x1 = Math.max(x1, s.x + HEAD.w / 2);
      y0 = Math.min(y0, s.y - HEAD.h / 2); y1 = Math.max(y1, s.y + HEAD.h / 2);
    }
    // Clear of the bar at the top and the buttons at the bottom.
    const compact = box.height < 360;
    const side = 44, top = compact ? 50 : 78, bottom = compact ? 54 : 66;
    const w = Math.max(80, box.width - side * 2), h = Math.max(80, box.height - top - bottom);
    const z = Math.max(.22, Math.min(1.1, w / (x1 - x0), h / (y1 - y0)));
    return { z, x: side + w / 2 - (x0 + x1) / 2 * z, y: top + h / 2 - (y0 + y1) / 2 * z };
  }
  function zoomAt(px: number, py: number, by: number) {
    followFit.current = false;
    const w = want.current, z = Math.max(.22, Math.min(2.2, w.z * by)), r = z / w.z;
    want.current = { z, x: px - (px - w.x) * r, y: py - (py - w.y) * r };
    run();
  }
  useImperativeHandle(ref, () => ({
    fit: () => { followFit.current = true; want.current = fitted(); run(); },
    zoom: by => { const b = size.current; zoomAt(b.width / 2, b.height / 2, by); },
    // Only when the plate is off the window or under the panel, and only as far as it takes.
    show: id => {
      const s = live.current.steps.find(x => x.id === id), b = size.current;
      if (!s) return;
      const w = want.current, hw = (s.parent === null ? HEAD.w : STEP.w) / 2 * w.z + 14, hh = 32 * w.z + 14, sx = s.x * w.z + w.x, sy = s.y * w.z + w.y;
      const right = b.width - (b.width > 760 ? 340 : 0), bottom = b.height - (b.width > 760 ? 0 : b.height * .47);
      const dx = sx - hw < 0 ? hw - sx : sx + hw > right ? right - hw - sx : 0, dy = sy - hh < 66 ? 66 + hh - sy : sy + hh > bottom ? bottom - hh - sy : 0;
      if (dx || dy) { followFit.current = false; want.current = { ...w, x: w.x + dx, y: w.y + dy }; run(); }
    },
  }));
  useLayoutEffect(() => {
    followFit.current = true;
    shown.current.clear(); eased.current.clear();
    want.current = fitted(); cam.current = { ...want.current };
    step.current(true);
    if (!calm.current) for (const e of eased.current.values()) { e.fill = 0; e.done = 0; }
    setIntro(true);
    const t = window.setTimeout(() => setIntro(false), 1400);
    return () => window.clearTimeout(t);
  }, [skill.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (!frame.current) clock.current = performance.now(); step.current(); run(); }); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = svg.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const b = el.getBoundingClientRect();
      // Two fingers sideways pan; the wheel and pinching zoom.
      if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) { followFit.current = false; want.current = { ...want.current, x: want.current.x - e.deltaX }; run(); return; }
      zoomAt(e.clientX - b.left, e.clientY - b.top, Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * (e.ctrlKey ? .008 : .0022)));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Pointer ----------
  // A pane can move or swap places without triggering a ResizeObserver.
  const toWorld = (e: { clientX: number; clientY: number }, b = svg.current!.getBoundingClientRect()): Point => {
    const c = cam.current;
    return { x: (e.clientX - b.left - c.x) / c.z, y: (e.clientY - b.top - c.y) / c.z };
  };
  const near = (p: Point, not: string) => live.current.steps.find(s => { const q = shown.current.get(s.id) ?? s; return s.id !== not && Math.abs(q.x - p.x) < STEP.w / 2 && Math.abs(q.y - p.y) < STEP.h / 2 + 6; })?.id ?? null;

  function down(e: ReactPointerEvent<SVGSVGElement>) {
    if ((e.button !== 0 && e.button !== 1) || drag.current) return;
    if (e.button === 1) e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const t = e.target as Element, id = t.closest<SVGGElement>("[data-node]")?.dataset.node ?? null, grow = t.closest("[data-grow]");
    svg.current!.setPointerCapture(e.pointerId);
    if (id && grow) drag.current = { kind: "grow", id, x0: e.clientX, y0: e.clientY, moved: false, over: null, at: null };
    else if (id && id !== CORE && e.button === 0) {
      const ids = [...(e.altKey ? [id] : branch(live.current, id))];
      drag.current = { kind: "node", id, x0: e.clientX, y0: e.clientY, moved: false, start: new Map(ids.map(x => { const s = live.current.steps.find(y => y.id === x)!; return [x, { x: s.x, y: s.y }]; })) };
      // A view still gliding would slide the plate out from under the pointer.
      want.current = { ...cam.current };
    } else drag.current = { kind: "pan", x0: e.clientX, y0: e.clientY, cam: { ...cam.current }, vx: 0, vy: 0, last: { x: e.clientX, y: e.clientY }, t: performance.now(), moved: false };
    if (drag.current.kind === "pan") want.current = { ...cam.current };
  }
  function move(e: ReactPointerEvent<SVGSVGElement>) {
    const d = drag.current, box = e.currentTarget.getBoundingClientRect();
    // The lamp leans towards the pointer.
    lampTo.current = { x: box.width * .42 + (e.clientX - box.left - box.width * .42) * .62, y: box.height * .2 + (e.clientY - box.top - box.height * .2) * .5 };
    const on = d ? null : (e.target as Element).closest<SVGGElement>("[data-node]")?.dataset.node ?? null;
    if (!d || d.kind === "node") hover.current = d ? d.id : on;
    run();
    if (!d) return;
    const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    if (!d.moved) { d.moved = true; setMode(d.kind); }
    if (d.kind === "pan") {
      followFit.current = false;
      const now = performance.now(), dt = Math.max(1, now - d.t);
      d.vx = .6 * d.vx + .4 * (e.clientX - d.last.x) / dt; d.vy = .6 * d.vy + .4 * (e.clientY - d.last.y) / dt;
      d.last = { x: e.clientX, y: e.clientY }; d.t = now;
      want.current = { ...want.current, x: d.cam.x + dx, y: d.cam.y + dy };
      cam.current.x = want.current.x; cam.current.y = want.current.y;
    } else if (d.kind === "node") {
      const from = d.start.get(d.id)!, to = slide({ x: from.x + dx / cam.current.z, y: from.y + dy / cam.current.z });
      for (const [id, p] of d.start) held.current.set(id, id === d.id ? to : follow(from, to, p));
    } else {
      const p = toWorld(e, box), on = near(p, d.id);
      if (on !== d.over) { d.over = on; joining.current = on; setOver(on); }
      const end = on ? shown.current.get(on)! : snap(p);
      d.at = end;
      const g = ghost.current!;
      g.style.display = "";
      (g.children[0] as SVGElement).setAttribute("d", pathOf(bough(d.id === CORE ? null : shown.current.get(d.id) ?? null, widthOf(d.id), end, STEP.w)));
      const body = g.children[1] as SVGElement;
      body.setAttribute("transform", `translate(${end.x} ${end.y})`); body.style.display = on ? "none" : "";
    }
    run();
  }
  function end(e: ReactPointerEvent<SVGSVGElement>, cancelled = false) {
    const d = drag.current;
    drag.current = null; joining.current = null; setMode(null); setOver(null);
    if (ghost.current) ghost.current.style.display = "none";
    if (!d) return;
    if (d.kind === "pan") {
      if (!d.moved) { const id = (document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-node]") as SVGElement | null)?.dataset.node; onSelect(id === CORE ? CORE : null); }
      else if (performance.now() - d.t < 60 && !calm.current) { want.current = { ...want.current, x: want.current.x + d.vx * 180, y: want.current.y + d.vy * 180 }; run(); }
    } else if (d.kind === "node") {
      if (d.moved && !cancelled) {
        const from = d.start.get(d.id)!, to = snap(held.current.get(d.id) ?? from);
        onMove(new Map([...d.start].map(([id, p]) => { const q = id === d.id ? to : follow(from, to, p); return [id, { x: Math.round(q.x), y: Math.round(q.y) }]; })));
      }
      else if (!d.moved) onSelect(d.id);
      held.current.clear(); run();
    } else if (!cancelled) {
      const parent = d.id === CORE ? null : d.id;
      if (!d.moved) onGrow(parent, null);
      else if (d.over) { if (parent) onLink(parent, d.over); }
      else if (d.at) onGrow(parent, d.at);
    }
  }
  // Escape while dragging puts everything back.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!ownsKeys(e)) return;
      if (e.key !== "Escape" || !drag.current) return;
      e.preventDefault(); e.stopImmediatePropagation();
      drag.current = null; joining.current = null; held.current.clear(); setMode(null); setOver(null);
      if (ghost.current) ghost.current.style.display = "none";
      run();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  function doubled(e: React.MouseEvent) {
    // The press was captured by the map, so look at what is really under the pointer.
    const t = document.elementFromPoint(e.clientX, e.clientY);
    if (!t || !svg.current!.contains(t) || t.closest("[data-grow]")) return;
    const id = t.closest<SVGGElement>("[data-node]")?.dataset.node;
    if (id && id !== CORE) onToggle(id);
    else if (!id) onAddAt(snap(toWorld(e)));
  }

  // ---------- Words ----------
  const known = skill.steps.filter(s => s.done).length;
  const byId = new Map(skill.steps.map(s => [s.id, s]));
  const depth = (s: Step) => { let d = 0, at: Step | undefined = s; while (at?.parent && d < 40) { at = byId.get(at.parent); d++; } return d; };
  const name = wrapTitle(skill.name || "Skill", 17, 2);
  const tab = (x: number, label: string) => (
    <g className="skt-grow" data-grow transform={`translate(${x} 0)`}><title>{label}</title><rect className="skt-hit" x={-16} y={-18} width={32} height={36} /><rect x={-11} y={-11} width={22} height={22} rx={6} /><path d="M-4.5 0H4.5M0-4.5V4.5" /></g>
  );
  const word = (t: string, y: number) => <text y={y}>{t}</text>;

  return (
    <div ref={stage} className="skt-stage" data-flat={flat || undefined}>
      <svg ref={svg} className="skt-canvas" data-mode={mode ?? undefined} data-intro={intro || undefined} role="application" aria-label={`${skill.name} skill tree`}
        onPointerDown={down} onPointerMove={move} onPointerUp={e => end(e)} onPointerCancel={e => end(e, true)} onLostPointerCapture={e => { if (drag.current) end(e, true); }} onPointerLeave={() => { hover.current = null; run(); }} onDoubleClick={doubled}>
        <g ref={world}>
          {flat && skill.steps.map(s => <path key={`t${s.id}`} ref={el => { if (el) lines.current.set(`t${s.id}`, el); else lines.current.delete(`t${s.id}`); }} data-a={s.parent && byId.has(s.parent) ? s.parent : CORE} data-b={s.id} className="skt-line" data-lit={s.done || undefined} />)}
          <g ref={ghost} className="skt-ghost" style={{ display: "none" }}><path /><rect x={-STEP.w / 2} y={-STEP.h / 2} width={STEP.w} height={STEP.h} rx={6} /></g>

          <g data-node={CORE} className="skt-core" data-selected={selected === CORE || undefined} data-empty={!skill.steps.length || undefined}>
            <rect className="skt-plate" x={-CENTRE.w / 2} y={-CENTRE.h / 2} width={CENTRE.w} height={CENTRE.h} rx={6} />
            {name.map((t, i) => <g key={i}>{word(t, (i - (name.length - 1) / 2) * 27 + (skill.steps.length ? -3 : 8))}</g>)}
            {skill.steps.length > 0 && <text className="skt-core-sub" y={name.length > 1 ? 37 : 31}>{known} of {skill.steps.length}</text>}
            {tab(CENTRE.w / 2 + 21, "Pull out to add a step")}
          </g>

          {skill.steps.map(s => {
            const head = s.parent === null, { w, h } = head ? HEAD : STEP, text = wrapTitle(s.title || "Untitled", head ? 19 : 20, 2);
            return (
              <g key={s.id} ref={el => { if (el) nodes.current.set(s.id, el); else nodes.current.delete(s.id); }} data-node={s.id} className="skt-node" data-state={stepState(skill, s)} data-head={head || undefined}
                data-selected={selected === s.id || undefined} data-over={over === s.id || undefined} style={{ "--tint": TINTS[colorIndex(skill, s)].color, "--n": depth(s) } as CSSProperties}>
                {text.some(t => t.endsWith("…")) && <title>{s.title}</title>}
                <rect className="skt-plate" x={-w / 2} y={-h / 2} width={w} height={h} rx={6} />
                <g className="skt-words" data-small={text.length > 1 || undefined}>{text.map((t, i) => <g key={i}>{word(t, (i - (text.length - 1) / 2) * 16 + (head ? 6 : 5))}</g>)}</g>
                {tab(sideOf(s) * (w / 2 + 19), "Pull out to add what comes next, or onto another step to join them")}
              </g>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
