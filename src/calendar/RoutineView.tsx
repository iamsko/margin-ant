// The Routine: what a day looks like. Day shows one day as a timeline that knows what time it is;
// Week shows all seven side by side. Drag across empty squares to make a block, drag a block to
// move it (Alt to copy), pull an edge to stretch it, click it twice to change its words.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { Eraser, MoreHorizontal, Plus, Trash2, X } from "lucide-react";
import {
  DAY_MIN, DAY_NAMES, blockBox, boxTimes, categoryMinutes, cellKey, copyToDay, dragBox, explodeDays, fitBlock, newRoutineId, paintCells,
  rows as rowTimes, slotAt, timeLabel, twinOn, weekMinute,
  type DragMode, type GridBox, type Routine, type RoutineBlock, type RoutineCategory, type Starter,
} from "./routineModel";
import { ensureNotificationPermission } from "../lib/reminders";
import { RoutineCountdown } from "./RoutineCountdown";
import { ReviewDrawer, RoutineMenu, SheetSettings, StarterPicker, hoursText } from "./RoutineParts";

type Metrics = { left: number; top: number; colW: number; rowH: number; /** Set when the sheet shows one day only. */ only: number | null };
type Drag = {
  mode: DragMode; id?: string; copy: boolean;
  /** Pointer when pressed, and now. */
  ox: number; oy: number; x: number; y: number;
  origin: GridBox; box: GridBox; live: boolean; m: Metrics;
};
type Paint = { cells: Set<string>; last: { col: number; row: number }; m: Metrics };
const EDGES = ["n", "s", "w", "e"] as const;
const SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const newId = () => crypto.randomUUID();

/** The grid's size on screen, read from its first and last squares. */
function measure(sheet: HTMLElement | null, n: number, only: number | null): Metrics | null {
  const a = sheet?.querySelector<HTMLElement>(`[data-cell="${only ?? 0},0"]`)?.getBoundingClientRect();
  const b = sheet?.querySelector<HTMLElement>(`[data-cell="${only ?? 6},${n - 1}"]`)?.getBoundingClientRect();
  if (!a || !b) return null;
  return { left: a.left, top: a.top, colW: (b.right - a.left) / (only === null ? 7 : 1), rowH: (b.bottom - a.top) / n, only };
}
/** A pointer in cell units. With one day showing, sideways movement never changes the day. */
const gridPoint = (m: Metrics, x: number, y: number) => ({ col: m.only === null ? (x - m.left) / m.colW : m.only + .5, row: (y - m.top) / m.rowH });

const LAYOUT_KEY = "marginant.routine.layout";
function readLayout(): "day" | "week" {
  try { return localStorage.getItem(LAYOUT_KEY) === "week" ? "week" : "day"; } catch { return "day"; }
}

function lengthText(minutes: number) {
  const total = Math.max(1, Math.round(minutes));
  const h = Math.floor(total / 60), m = total % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
}

/** Ticks once every 20 seconds, so the now line and countdowns stay true. */
function useClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 20_000); return () => window.clearInterval(t); }, []);
  return now;
}

export function RoutineView({ routine: saved, shelf, hour24, onChange: save, onShelf }: {
  routine: Routine; shelf: Routine[]; hour24: boolean;
  onChange: (r: Routine) => void;
  onShelf: (active: Routine, shelf: Routine[]) => void;
}) {
  // Each day stands alone: a block saved across several days is shown, edited and saved day by day.
  const routine = useMemo(() => ({ ...saved, blocks: explodeDays(saved.blocks) }), [saved]);
  const onChange = (r: Routine) => save({ ...r, blocks: explodeDays(r.blocks) });
  const times = useMemo(() => rowTimes(routine), [routine.from, routine.to, routine.step]); // eslint-disable-line react-hooks/exhaustive-deps
  const n = times.length;
  const [drag, setDragState] = useState<Drag | null>(null);
  const [paint, setPaintState] = useState<Paint | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; x: number; y: number } | null>(null);
  const [lastCategory, setLastCategory] = useState(routine.categories[0]?.id ?? "work");
  const [mode, setMode] = useState<"arrange" | "paint">("arrange");
  const [brush, setBrush] = useState<string>(routine.categories[0]?.id ?? "work");
  const [layout, setLayoutState] = useState(readLayout);
  /** The day showing in Day, or null to follow today. */
  const [picked, setPicked] = useState<number | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const catById = new Map(routine.categories.map(c => [c.id, c]));

  // Listeners added once per drag read the latest of everything through these.
  const dragRef = useRef<Drag | null>(null);
  const paintRef = useRef<Paint | null>(null);
  const live = useRef(routine); live.current = routine;
  const setDrag = (d: Drag | null) => { dragRef.current = d; setDragState(d); };
  const setPaint = (p: Paint | null) => { paintRef.current = p; setPaintState(p); };

  // ---------- Time ----------
  const nowMs = useClock();
  const nowDate = new Date(nowMs);
  const tWeek = weekMinute(nowDate);
  const todayIdx = (nowDate.getDay() + 6) % 7;
  const nowMins = nowDate.getHours() * 60 + nowDate.getMinutes() + nowDate.getSeconds() / 60;
  // In the small hours a sheet that runs past midnight is still on yesterday's column.
  const night = routine.to > DAY_MIN && nowMins + DAY_MIN < routine.to && nowMins < routine.from;
  const col = night ? (todayIdx + 6) % 7 : todayIdx;
  const colMin = night ? nowMins + DAY_MIN : nowMins;
  const nowRow = (colMin - routine.from) / routine.step;
  const viewDay = picked ?? col;
  const only = layout === "day" ? viewDay : null;
  const days = only === null ? [0, 1, 2, 3, 4, 5, 6] : [only];
  function setLayout(l: "day" | "week") {
    setLayoutState(l); setSelected(null);
    if (l === "day") { setMode("arrange"); setPicked(null); }
    try { localStorage.setItem(LAYOUT_KEY, l); } catch { /* not remembered */ }
  }
  const pickDay = (d: number) => { setPicked(d === col ? null : d); setSelected(null); };
  const current = slotAt(routine, tWeek);
  const minutes = useMemo(() => categoryMinutes(routine), [routine]);

  // ---------- Undo ----------
  const history = useRef<{ past: Routine[]; future: Routine[] }>({ past: [], future: [] });
  const editStart = useRef<Routine | null>(null);
  const [, bump] = useState(0);
  function commit(next: Routine) {
    const h = history.current;
    h.past.push(live.current); if (h.past.length > 80) h.past.shift();
    h.future = [];
    onChange(next); bump(v => v + 1);
  }
  function undo() {
    const h = history.current, prev = h.past.pop();
    if (!prev) return;
    h.future.push(live.current); onChange(prev); bump(v => v + 1);
  }
  function redo() {
    const h = history.current, next = h.future.pop();
    if (!next) return;
    h.past.push(live.current); onChange(next); bump(v => v + 1);
  }
  // Switching routines starts a fresh history.
  useEffect(() => { history.current = { past: [], future: [] }; setSelected(null); setEditing(null); bump(v => v + 1); }, [routine.id]);

  function openEditor(id: string, x: number, y: number, fresh = false) {
    editStart.current = fresh ? null : live.current;
    setSelected(id); setEditing({ id, x, y });
  }
  const closeRef = useRef(() => {});
  const [stableClose] = useState(() => () => closeRef.current());
  function closeEditor() {
    const before = editStart.current;
    if (before && before !== live.current) { history.current.past.push(before); history.current.future = []; }
    editStart.current = null; setEditing(null);
  }
  closeRef.current = closeEditor;
  const patchBlock = (id: string, change: Partial<RoutineBlock>) =>
    onChange({ ...live.current, blocks: live.current.blocks.map(b => b.id === id ? fitBlock({ ...b, ...change }, live.current) : b) });

  // ---------- Routines ----------
  function switchTo(id: string) {
    const target = shelf.find(r => r.id === id);
    if (!target) return;
    onShelf(target, [...shelf.filter(r => r.id !== id), routine]);
  }
  function addRoutine(next: Routine) { onShelf(next, [...shelf, routine]); }
  function applyStarter(s: Starter, asNew: boolean) {
    const week = s.build();
    if (asNew) { addRoutine({ ...routine, ...week, id: newRoutineId(), title: s.name, log: {}, targets: {} }); return; }
    if (routine.blocks.length && !confirm(`Replace this routine's blocks with “${s.name}”?`)) return;
    commit({ ...routine, ...week });
  }

  // ---------- Pointer ----------
  function begin(e: ReactPointerEvent, dmode: DragMode, b?: RoutineBlock) {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const m = measure(sheet.current, n, only);
    if (!m) return;
    const p = gridPoint(m, e.clientX, e.clientY);
    if (mode === "paint") {
      const c = Math.max(0, Math.min(6, Math.floor(p.col))), r = Math.max(0, Math.min(n - 1, Math.floor(p.row)));
      setPaint({ cells: new Set([cellKey(c, r)]), last: { col: c, row: r }, m });
      return;
    }
    let origin: GridBox;
    if (b) origin = blockBox(b, routine);
    else {
      const c = Math.max(0, Math.min(6, Math.floor(p.col))), r = Math.max(0, Math.min(n - 1, Math.floor(p.row)));
      origin = { d0: c, d1: c, r0: r, r1: r + 1 };
    }
    setDrag({ mode: dmode, id: b?.id, copy: dmode === "move" && e.altKey, ox: e.clientX, oy: e.clientY, x: e.clientX, y: e.clientY, origin, box: origin, live: false, m });
  }
  function onSheetDown(e: ReactPointerEvent) {
    const t = e.target as HTMLElement;
    if (mode === "paint") { if (t.closest("[data-cell], .rt-block")) begin(e, "make"); return; }
    if (t.closest(".rt-block") || !t.closest("[data-cell]")) return;
    begin(e, "make");
  }

  function finish(d: Drag) {
    const r = live.current;
    if (d.mode === "make") {
      if (!d.live && selected) { setSelected(null); return; }
      const block: RoutineBlock = { id: newId(), ...boxTimes(d.box, r), label: "", category: lastCategory };
      commit({ ...r, blocks: [...r.blocks, block] });
      openEditor(block.id, d.x, d.y, true);
      return;
    }
    const b = r.blocks.find(x => x.id === d.id);
    if (!b) return;
    if (!d.live) {
      // First click picks the block; a second click opens its words and colour.
      if (selected === b.id) openEditor(b.id, d.x, d.y); else setSelected(b.id);
      return;
    }
    const placed = { ...b, ...boxTimes(d.box, r) };
    if (d.mode === "w" || d.mode === "e") {
      // Pulling sideways copies the block onto the days it is pulled across.
      let blocks = r.blocks;
      for (let day = d.box.d0; day <= d.box.d1; day++) if (day !== b.day0 && !twinOn(blocks, b, day)) blocks = copyToDay(blocks, b.id, day, newId);
      if (blocks !== r.blocks) commit({ ...r, blocks });
      setSelected(b.id);
      return;
    }
    if (d.copy) {
      const copy = { ...placed, id: newId() };
      commit({ ...r, blocks: [...r.blocks, copy] }); setSelected(copy.id);
    } else {
      commit({ ...r, blocks: r.blocks.map(x => x.id === b.id ? placed : x) }); setSelected(b.id);
    }
  }
  const finishRef = useRef(finish); finishRef.current = finish;
  const paintDone = useRef((p: Paint) => { void p; });
  paintDone.current = (p: Paint) => {
    const r = live.current;
    commit({ ...r, blocks: paintCells(r, p.cells, brush === "erase" ? null : brush, newId) });
  };

  const dragging = drag !== null || paint !== null;
  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => {
      const p = paintRef.current;
      if (p) {
        const g = gridPoint(p.m, e.clientX, e.clientY);
        const to = { col: Math.max(0, Math.min(6, Math.floor(g.col))), row: Math.max(0, Math.min(n - 1, Math.floor(g.row))) };
        // Fill every square between the last point and this one, so a quick stroke leaves no gaps.
        const steps = Math.max(Math.abs(to.col - p.last.col), Math.abs(to.row - p.last.row));
        if (!steps) return;
        const cells = new Set(p.cells);
        for (let i = 1; i <= steps; i++) {
          cells.add(cellKey(Math.round(p.last.col + (to.col - p.last.col) * i / steps), Math.round(p.last.row + (to.row - p.last.row) * i / steps)));
        }
        setPaint({ ...p, cells, last: to });
        return;
      }
      const d = dragRef.current;
      if (!d) return;
      const isLive = d.live || Math.hypot(e.clientX - d.ox, e.clientY - d.oy) > 4;
      const box = isLive ? dragBox(d.mode, d.origin, gridPoint(d.m, d.ox, d.oy), gridPoint(d.m, e.clientX, e.clientY), n) : d.box;
      setDrag({ ...d, x: e.clientX, y: e.clientY, live: isLive, box, copy: d.mode === "move" && (d.copy || e.altKey) });
    };
    const up = () => {
      const p = paintRef.current, d = dragRef.current;
      setPaint(null); setDrag(null);
      if (p) paintDone.current(p);
      else if (d) finishRef.current(d);
    };
    const cancel = () => { setPaint(null); setDrag(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); cancel(); } };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", key, true);
    };
  }, [dragging, n]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Keyboard ----------
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    if (dragRef.current || paintRef.current) return;
    if (editing) { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); closeEditor(); } return; }
    const t = e.target as HTMLElement | null;
    if (t?.closest?.("input, textarea, select, [contenteditable='true'], .rt-pop")) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (mod && k === "z") { stop(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && k === "y") { stop(); redo(); return; }
    if (!mod && !e.altKey && k === "b" && layout === "week") { stop(); setMode(m => m === "paint" ? "arrange" : "paint"); setSelected(null); return; }
    if (mode === "paint") {
      if (k === "escape") { stop(); setMode("arrange"); return; }
      if (k === "e") { stop(); setBrush("erase"); return; }
      const i = Number(k) - 1;
      if (!mod && i >= 0 && i < routine.categories.length) { stop(); setBrush(routine.categories[i].id); }
      return;
    }
    if (layout === "day" && !mod && (k === "arrowleft" || k === "arrowright")) { stop(); pickDay((viewDay + (k === "arrowleft" ? 6 : 1)) % 7); return; }
    const r = live.current, b = selected ? r.blocks.find(x => x.id === selected) : undefined;
    if (!b) return;
    const box = blockBox(b, r), place = (x: GridBox) => ({ ...b, ...boxTimes(x, r) });
    const arrows: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
    if (arrows[k]) {
      stop();
      const [dx, dy] = arrows[k];
      const next = !e.shiftKey ? dragBox("move", box, { col: 0, row: 0 }, { col: dx, row: dy }, n)
        : dy ? dragBox("s", box, { col: 0, row: 0 }, { col: 0, row: box.r1 + dy }, n)
        : dragBox("e", box, { col: 0, row: 0 }, { col: box.d1 + dx + .5, row: 0 }, n);
      commit({ ...r, blocks: r.blocks.map(x => x.id === b.id ? place(next) : x) });
    } else if (k === "delete" || k === "backspace") {
      stop(); commit({ ...r, blocks: r.blocks.filter(x => x.id !== b.id) }); setSelected(null);
    } else if (mod && k === "d") {
      stop();
      const span = box.d1 - box.d0 + 1, tall = box.r1 - box.r0;
      const next = only === null && box.d1 + span <= 6 ? dragBox("move", box, { col: 0, row: 0 }, { col: span, row: 0 }, n)
        : dragBox("move", box, { col: 0, row: 0 }, { col: 0, row: tall }, n);
      const copy = { ...place(next), id: newId() };
      commit({ ...r, blocks: [...r.blocks, copy] }); setSelected(copy.id);
    } else if (k === "enter") {
      stop();
      const rect = sheet.current?.querySelector(`[data-block="${b.id}"]`)?.getBoundingClientRect();
      openEditor(b.id, rect ? rect.left : 240, rect ? rect.bottom - 8 : 240);
    } else if (k === "escape") {
      stop(); setSelected(null);
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  // A block that was deleted elsewhere is no longer selected; a removed category is no longer the brush.
  useEffect(() => {
    if (selected && !routine.blocks.some(b => b.id === selected)) setSelected(null);
  }, [routine.blocks, selected]);
  useEffect(() => {
    if (brush !== "erase" && !routine.categories.some(c => c.id === brush)) setBrush(routine.categories[0]?.id ?? "erase");
  }, [routine.categories, brush]);

  // ---------- What to draw ----------
  const editingBlock = editing ? routine.blocks.find(b => b.id === editing.id) : undefined;
  const ghost = drag?.live && (drag.mode === "make" || drag.copy) ? drag.box : null;
  const ghostColor = drag?.mode === "make" ? catById.get(lastCategory)?.color
    : catById.get(routine.blocks.find(b => b.id === drag?.id)?.category ?? "")?.color;
  const badge = drag?.live ? (() => {
    const t = boxTimes(drag.box, routine);
    const days = t.day0 === t.day1 ? DAY_NAMES[t.day0] : `${SHORT[t.day0]} – ${SHORT[t.day1]}`;
    return `${days} · ${timeLabel(t.start, hour24)} – ${timeLabel(t.end, hour24)} · ${lengthText(t.end - t.start)}`;
  })() : "";
  const area = (x: GridBox) => ({ gridRow: `${x.r0 + 2} / ${x.r1 + 2}`, gridColumn: only === null ? `${x.d0 + 2} / ${x.d1 + 3}` : "2" });
  const nameOf = (b: RoutineBlock) => b.label || catById.get(b.category)?.name || "Untitled";

  return (
    <div className="rt-wrap" data-layout={layout} data-mode={mode} data-drag={drag?.live ? (drag.copy ? "copy" : drag.mode) : paint ? "paint" : undefined}>
      <div className="rt-bar-top">
        <RoutineMenu active={routine} shelf={shelf} onSwitch={switchTo} onRename={title => onChange({ ...routine, title })}
          onNew={() => addRoutine({ ...routine, id: newRoutineId(), title: "New routine", blocks: [], log: {}, targets: {} })}
          onDuplicate={() => addRoutine({ ...routine, id: newRoutineId(), title: `${routine.title} copy`, log: {} })}
          onDelete={() => { const [first, ...rest] = shelf; if (first) onShelf(first, rest); }}
          onStarter={s => applyStarter(s, routine.blocks.length > 0)} />

        <RoutineCountdown routine={routine} hour24={hour24} />

        <div className="rt-actions">
          <div className="rt-layout" role="radiogroup" aria-label="Show">
            <button type="button" role="radio" aria-checked={layout === "day"} onClick={() => setLayout("day")}>Day</button>
            <button type="button" role="radio" aria-checked={layout === "week"} onClick={() => setLayout("week")}>Week</button>
          </div>
          {mode === "paint" && (
            <div className="rt-brushes" role="radiogroup" aria-label="Brush">
              {routine.categories.map((c, i) => (
                <button key={c.id} type="button" role="radio" aria-checked={brush === c.id} title={`${c.name} (${i + 1})`} onClick={() => setBrush(c.id)}>
                  <i style={{ background: c.color }} />
                </button>
              ))}
              <button type="button" role="radio" aria-checked={brush === "erase"} title="Rub out (E)" onClick={() => setBrush("erase")}><Eraser size={14} /></button>
              <button type="button" aria-label="Stop painting" title="Stop painting (Esc)" onClick={() => setMode("arrange")}><X size={14} /></button>
            </div>
          )}
          <SheetSettings routine={routine} hour24={hour24}
            onChange={change => {
              if (change.alerts) void ensureNotificationPermission();
              const next = { ...routine, ...change };
              commit({ ...next, blocks: change.from !== undefined || change.to !== undefined ? next.blocks.map(b => fitBlock(b, next)) : next.blocks });
            }}
            onUndo={history.current.past.length ? undo : undefined} onRedo={history.current.future.length ? redo : undefined}
            onReview={() => setReviewOpen(true)}
            onPaint={() => { setLayout("week"); setMode("paint"); setSelected(null); }}
            onClear={() => { commit({ ...routine, blocks: [] }); setSelected(null); }}>
            <button type="button" className="rt-tool" aria-label="More" title="More"><MoreHorizontal size={17} /></button>
          </SheetSettings>
        </div>
      </div>

      <div className="rt-body">
        <div className="rt-paper">
          <div className="rt-sheet" ref={sheet} onPointerDown={onSheetDown} style={{ gridTemplateRows: `auto repeat(${n}, minmax(16px, 1fr))`, gridTemplateColumns: `76px repeat(${days.length}, minmax(0, 1fr))` }}>
            <div className="rt-corner" />
            {days.map((d, i) => <button type="button" key={d} className="rt-day" data-today={d === col || undefined} style={{ gridColumn: i + 2 }}
              title={only === null ? `Open ${DAY_NAMES[d]}` : undefined} disabled={only !== null}
              onClick={() => { setLayout("day"); pickDay(d); }}>{DAY_NAMES[d]}{only !== null && d === col && <small>Today</small>}</button>)}

            {times.map((t, row) => (
              <div key={`t${t}`} className="rt-time" style={{ gridRow: row + 2 }} data-first={row === 0 || undefined}>
                {(t % 60 === 0 || row === 0) && <span>{timeLabel(t, hour24)}</span>}
              </div>
            ))}
            {times.flatMap((t, row) => days.map((day, i) => (
              <div key={`c${day}-${row}`} className="rt-cell" data-hour={t % 60 === 0 || undefined} data-cell={`${day},${row}`} style={{ gridRow: row + 2, gridColumn: i + 2 }} />
            )))}

            {only === null && <div className="rt-todaycol" style={{ gridRow: `2 / ${n + 2}`, gridColumn: col + 2 }} />}

            {routine.blocks.map(b => {
              if (b.end <= routine.from || b.start >= routine.to || (only !== null && (only < b.day0 || only > b.day1))) return null;
              const moving = !!drag?.live && drag.id === b.id && !drag.copy;
              const box = moving ? drag!.box : blockBox(b, routine);
              const cat = catById.get(b.category);
              const tall = box.r1 - box.r0;
              const isNow = current?.slot.block.id === b.id && (only === null || current.slot.day === only);
              const past = only === col && b.end <= colMin;
              const shown = moving ? boxTimes(box, routine) : b;
              return (
                <div key={b.id} data-block={b.id} className="rt-block" data-big={(only === null ? tall >= 6 : tall >= 3) || undefined}
                  data-short={tall === 1 || undefined} data-selected={selected === b.id || undefined} data-moving={moving || undefined}
                  data-now={isNow || undefined} data-past={past || undefined} style={{ ...area(box), "--k": cat?.color ?? "#999" } as CSSProperties}
                  onPointerDown={e => begin(e, "move", b)}
                  title={`${nameOf(b)} · ${timeLabel(b.start, hour24)} – ${timeLabel(b.end, hour24)}`}>
                  <span>{b.label || cat?.name}</span>
                  {(only !== null || tall >= 2) && <small>{timeLabel(shown.start, hour24)} – {timeLabel(shown.end, hour24)}{isNow && only !== null && <b> · {lengthText(current!.left)} left</b>}</small>}
                  {mode === "arrange" && (only === null ? EDGES : EDGES.slice(0, 2)).map(h => <i key={h} className={`rt-h is-${h}`} onPointerDown={e => begin(e, h, b)} />)}
                </div>
              );
            })}

            {nowRow >= 0 && nowRow < n && days.includes(col) && (
              <div className="rt-nowline" style={{ gridRow: Math.floor(nowRow) + 2, gridColumn: only === null ? col + 2 : 2 }} aria-hidden="true">
                <i style={{ top: `${(nowRow % 1) * 100}%` }} />
              </div>
            )}

            {paint && [...paint.cells].map(k => {
              const [d, r] = k.split(",").map(Number);
              return <div key={`p${k}`} className="rt-paint" data-erase={brush === "erase" || undefined}
                style={{ gridRow: r + 2, gridColumn: d + 2, "--k": catById.get(brush)?.color ?? "#999" } as CSSProperties} />;
            })}

            {ghost && <div className="rt-ghost" style={{ ...area(ghost), "--k": ghostColor ?? "#999" } as CSSProperties} />}

            {!routine.blocks.length && mode === "arrange" && <StarterPicker onStarter={s => applyStarter(s, false)} onPaint={() => { setLayout("week"); setMode("paint"); }} />}
          </div>

          <Legend categories={routine.categories} minutes={minutes} targets={routine.targets}
            onChange={categories => onChange({ ...routine, categories })}
            onRemove={id => commit({ ...routine, categories: routine.categories.filter(c => c.id !== id), blocks: routine.blocks.filter(b => b.category !== id) })} />
        </div>

        {layout === "day" && !reviewOpen && <WeekStrip routine={routine} day={viewDay} today={col} onPick={pickDay} />}
        {reviewOpen && <ReviewDrawer routine={routine} onTargets={targets => onChange({ ...routine, targets })} onClose={() => setReviewOpen(false)} />}
      </div>

      {mode === "paint" && <p className="rt-foot">Drag across squares to paint. 1–9 pick a colour, E rubs out, Esc stops.</p>}

      {badge && <div className="rt-badge" style={{ left: Math.min(drag!.x + 16, window.innerWidth - 320), top: drag!.y + 18 }}>{badge}</div>}

      {editingBlock && editing && (
        <BlockEditor block={editingBlock} categories={routine.categories} hour24={hour24} times={times} step={routine.step} to={routine.to}
          at={editing} onDays={new Set(DAY_NAMES.map((_, d) => d).filter(d => d === editingBlock.day0 || !!twinOn(routine.blocks, editingBlock, d)))}
          onToggleDay={day => {
            const r = live.current, b = r.blocks.find(x => x.id === editing.id), twin = b && twinOn(r.blocks, b, day);
            if (!b || day === b.day0) return;
            onChange({ ...r, blocks: twin ? r.blocks.filter(x => x.id !== twin.id) : copyToDay(r.blocks, b.id, day, newId) });
          }}
          onChange={change => { patchBlock(editingBlock.id, change); if (change.category) setLastCategory(change.category); }}
          onDelete={() => { const r = live.current; editStart.current = null; commit({ ...r, blocks: r.blocks.filter(b => b.id !== editingBlock.id) }); setEditing(null); setSelected(null); }}
          onClose={stableClose} />
      )}
    </div>
  );
}

/** All seven days as slim columns beside Day: see the shape of the week and pick a day. */
function WeekStrip({ routine, day, today, onPick }: { routine: Routine; day: number; today: number; onPick: (d: number) => void }) {
  const color = new Map(routine.categories.map(c => [c.id, c.color]));
  const span = routine.to - routine.from;
  return (
    <aside className="rt-strip" aria-label="Pick a day">
      <div className="rt-strip-days">
        {SHORT.map((name, d) => (
          <button key={name} type="button" aria-pressed={d === day} data-today={d === today || undefined} aria-label={DAY_NAMES[d]} title={DAY_NAMES[d]} onClick={() => onPick(d)}>
            <span>{name.slice(0, 1)}</span>
            <i>
              {routine.blocks.map(b => d < b.day0 || d > b.day1 || b.end <= routine.from || b.start >= routine.to ? null : (
                <u key={b.id} style={{ top: `${Math.max(0, b.start - routine.from) / span * 100}%`, height: `${(Math.min(b.end, routine.to) - Math.max(b.start, routine.from)) / span * 100}%`,
                  background: `color-mix(in oklab, ${color.get(b.category) ?? "#999"} 60%, var(--bg-surface))` }} />
              ))}
            </i>
          </button>
        ))}
      </div>
    </aside>
  );
}

function Legend({ categories, minutes, targets, onChange, onRemove }: {
  categories: RoutineCategory[]; minutes: Record<string, number>; targets: Record<string, number>;
  onChange: (c: RoutineCategory[]) => void; onRemove: (id: string) => void;
}) {
  return (
    <div className="rt-legend">
      {categories.map(c => {
        const have = minutes[c.id] ?? 0, goal = targets[c.id];
        return (
          <div key={c.id} className="rt-key">
            <label className="rt-key-color" title="Change colour" style={{ background: c.color }}>
              <input type="color" value={c.color} aria-label={`Colour of ${c.name}`} onChange={e => onChange(categories.map(x => x.id === c.id ? { ...x, color: e.target.value } : x))} />
            </label>
            <input className="rt-key-name" value={c.name} aria-label="Category name" size={Math.max(3, c.name.length)} onKeyDown={e => e.stopPropagation()}
              onChange={e => onChange(categories.map(x => x.id === c.id ? { ...x, name: e.target.value } : x))} />
            {have > 0 && <em className="rt-key-hours" data-goal={goal ? (have >= goal ? "met" : "short") : undefined}
              title={goal ? `${hoursText(have)} planned a week, goal ${hoursText(goal)}` : `${hoursText(have)} planned a week`}>{hoursText(have)}</em>}
            {categories.length > 1 && <button type="button" className="rt-key-remove" aria-label={`Remove ${c.name}`} title="Remove (its blocks go too)"
              onClick={() => { if (confirm(`Remove “${c.name}” and its blocks?`)) onRemove(c.id); }}><X size={10} /></button>}
          </div>
        );
      })}
      <button type="button" className="rt-key-add" title="Add a category"
        onClick={() => onChange([...categories, { id: newId(), name: "New", color: ["#e5cb6e", "#ec9cab", "#7fbbe8", "#b59de8", "#95c9a2"][categories.length % 5] }])}>
        <Plus size={12} /></button>
    </div>
  );
}

function BlockEditor({ block, categories, hour24, times, step, to, at, onDays, onToggleDay, onChange, onDelete, onClose }: {
  block: RoutineBlock; categories: RoutineCategory[]; hour24: boolean; times: number[]; step: number; to: number;
  at: { x: number; y: number }; /** The days that have this same block. */ onDays: ReadonlySet<number>; onToggleDay: (day: number) => void; onChange: (c: Partial<RoutineBlock>) => void; onDelete: () => void; onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, [block.id]);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const t = window.setTimeout(() => window.addEventListener("pointerdown", away, true), 0);
    return () => { window.clearTimeout(t); window.removeEventListener("pointerdown", away, true); };
  }, [onClose]);
  const left = Math.min(at.x + 12, window.innerWidth - 300), top = Math.min(at.y + 12, window.innerHeight - 410);
  const ends = [...times.slice(1), to];
  return (
    <div className="rt-editor" ref={box} style={{ left, top }} role="dialog" aria-label="Edit block" onKeyDown={e => e.stopPropagation()}>
      <input ref={input} className="rt-editor-label" value={block.label} placeholder="What happens here?" onChange={e => onChange({ label: e.target.value })}
        onKeyDown={e => { if (e.key === "Enter") onClose(); }} />
      <div className="rt-editor-cats">
        {categories.map(c => (
          <button key={c.id} type="button" aria-pressed={block.category === c.id} onClick={() => onChange({ category: c.id })}>
            <i style={{ background: c.color }} />{c.name}
          </button>
        ))}
      </div>
      <div className="rt-editor-days" role="group" aria-label="Days">
        {DAY_NAMES.map((name, d) => (
          <button key={name} type="button" aria-pressed={onDays.has(d)} data-own={d === block.day0 || undefined} aria-label={name}
            title={d === block.day0 ? `${name}, the day you are editing` : onDays.has(d) ? `Remove from ${name}` : `Copy to ${name}`}
            onClick={() => onToggleDay(d)}>{name.slice(0, 2)}</button>
        ))}
      </div>
      <div className="rt-editor-row">
        <select aria-label="Starts" value={block.start} onChange={e => { const s = Number(e.target.value); onChange({ start: s, end: Math.max(block.end, s + step) }); }}>
          {times.map(t => <option key={t} value={t}>{timeLabel(t, hour24)}</option>)}
        </select>
        <span>to</span>
        <select aria-label="Ends" value={block.end} onChange={e => onChange({ end: Number(e.target.value) })}>
          {ends.filter(t => t > block.start).map(t => <option key={t} value={t}>{t === 24 * 60 ? "Midnight" : timeLabel(t, hour24)}</option>)}
        </select>
      </div>
      <footer>
        <button type="button" className="rt-editor-delete" onClick={onDelete}><Trash2 size={13} /> Delete</button>
        <button type="button" className="rt-editor-done" onClick={onClose}>Done</button>
      </footer>
    </div>
  );
}
