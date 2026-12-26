import { usePaneKeys } from "../windows/paneScope";
// Each column represents one day of the current local week. The schedule repeats,
// but completion is attached to the particular date in the column header.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { ChartColumn, Check, Eraser, Plus, Trash2, X } from "lucide-react";
import {
  DAY_MIN, DAY_NAMES, DEFAULT_CATEGORIES, blockBox, boxTimes, cellKey, copyToDay, dragBox, explodeDays, fullDay, newRoutineId, paintCells,
  placeRoutineBlock, resolveRoutineBlocks, rows as rowTimes, timeLabel, twinOn,
  type DragMode, type GridBox, type Routine, type RoutineBlock, type RoutineCategory, type Starter,
} from "./routineModel";
import { ensureNotificationPermission } from "../lib/reminders";
import { RoutineCountdown } from "./RoutineCountdown";
import { todayKey, weekDays } from "./calendarModel";
import { isBlockDone, setBlockDone, weeklyCategoryMinutes } from "./routineAnalytics";
import { RoutineDashboard } from "./RoutineDashboard";
import "./routine.css";
import { RoutineMenu, SheetSettings, StarterPicker, hoursText } from "./RoutineParts";

type Metrics = { left: number; top: number; colW: number; rowH: number; scrollX: number; scrollY: number };
type Drag = {
  mode: DragMode; id?: string; copy: boolean;
  /** Pointer when pressed. */
  ox: number; oy: number;
  origin: GridBox; box: GridBox; live: boolean; m: Metrics;
};
type Paint = { cells: Set<string>; last: { col: number; row: number }; m: Metrics };
const EDGES = ["n", "s", "w", "e"] as const;
const days = DAY_NAMES.map((_, day) => day);
const SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const newId = () => crypto.randomUUID();

/** The grid's size on screen, read from its first and last squares. */
function measure(sheet: HTMLElement | null, n: number): Metrics | null {
  if (!sheet) return null;
  const a = sheet.querySelector('[data-cell="0,0"]')?.getBoundingClientRect();
  const b = sheet.querySelector(`[data-cell="6,${n - 1}"]`)?.getBoundingClientRect();
  if (!a || !b) return null;
  return { left: a.left, top: a.top, colW: (b.right - a.left) / 7, rowH: (b.bottom - a.top) / n,
    scrollX: sheet.scrollLeft, scrollY: sheet.scrollTop };
}
function gridPoint(m: Metrics, x: number, y: number, sheet?: HTMLElement | null) {
  const dx = sheet ? sheet.scrollLeft - m.scrollX : 0;
  const dy = sheet ? sheet.scrollTop - m.scrollY : 0;
  return { col: (x + dx - m.left) / m.colW, row: (y + dy - m.top) / m.rowH };
}

function onGrid(r: Routine) {
  return fullDay({ ...r, blocks: resolveRoutineBlocks(r.blocks) });
}

/** Off-grid times can come from a previous interval. Keep the original duration on move and copy. */
function placedBlock(b: RoutineBlock, box: GridBox, r: Routine, mode: DragMode) {
  const times = boxTimes(box, r);
  if (mode === "move") {
    const delta = (box.r0 - blockBox(b, r).r0) * r.step;
    const start = Math.max(r.from, Math.min(b.start + delta, r.to - (b.end - b.start)));
    return { ...b, ...times, start, end: start + (b.end - b.start) };
  }
  if (mode === "n") return { ...b, start: Math.min(times.start, b.end - Math.min(15, b.end - b.start)) };
  if (mode === "s") return { ...b, end: Math.max(times.end, b.start + Math.min(15, b.end - b.start)) };
  return { ...b, day0: times.day0, day1: times.day1 };
}

function rangeText(b: Pick<RoutineBlock, "start" | "end">, hour24: boolean) {
  let start = timeLabel(b.start, hour24), end = timeLabel(b.end, hour24);
  if (!hour24) {
    if (start.slice(-2) === end.slice(-2)) start = start.slice(0, -3);
    start = start.replace(":00", "");
    end = end.replace(":00", "");
  }
  return `${start} – ${end}${b.end > DAY_MIN ? " +1" : ""}`;
}

function lengthText(minutes: number) {
  const total = Math.max(1, Math.round(minutes));
  const h = Math.floor(total / 60), m = total % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
}

/** Tick at the minute boundary and catch up immediately after sleep. */
function useClock() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: number;
    function tick() {
      window.clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      timer = window.setTimeout(tick, 60_000 - time % 60_000);
    }
    tick();
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return now;
}

export function RoutineView({ routine: saved, shelf, hour24, onChange: save, onShelf }: {
  routine: Routine; shelf: Routine[]; hour24: boolean;
  onChange: (r: Routine) => void;
  onShelf: (active: Routine, shelf: Routine[]) => void;
}) {
  const ownsKeys = usePaneKeys();
  // Each day stands alone: a block saved across several days is shown, edited and saved day by day.
  const routine = useMemo(() => onGrid(saved), [saved]);
  function onChange(r: Routine) {
    const next = onGrid(r);
    save(next);
    return next.blocks;
  }
  const times = useMemo(() => rowTimes(routine), [routine.from, routine.to, routine.step]); // eslint-disable-line react-hooks/exhaustive-deps
  const n = times.length;
  const [drag, setDragState] = useState<Drag | null>(null);
  const [paint, setPaintState] = useState<Paint | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [lastCategory, setLastCategory] = useState(routine.categories[0]?.id ?? "work");
  const [mode, setMode] = useState<"arrange" | "paint">("arrange");
  const [brush, setBrush] = useState<string>(routine.categories[0]?.id ?? "work");
  const [showStarter, setShowStarter] = useState(!routine.blocks.length);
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
  const todayIdx = (nowDate.getDay() + 6) % 7;
  const nowMins = nowDate.getHours() * 60 + nowDate.getMinutes();
  const nowRow = (nowMins - routine.from) / routine.step;
  const rowHeight = { 15: 23, 30: 27, 60: 51 }[routine.step];
  const pixels = (minutes: number) => minutes / routine.step * rowHeight;
  const today = todayKey(nowDate);
  const dates = useMemo(() => weekDays(today, 1), [today]);
  const minutes = useMemo(() => weeklyCategoryMinutes(routine), [routine]);
  const scroll = useRef<{ x: number; y: number } | null>(null);
  const intervalAnchor = useRef<number | null>(null);
  function scrollToNow() {
    const el = sheet.current, m = measure(el, n);
    if (!el || !m) return;
    const bounds = el.getBoundingClientRect();
    const corner = el.querySelector(".rt-corner")!.getBoundingClientRect();
    const top = corner.height + Math.max(0, el.clientHeight - corner.height) * .35;
    const left = corner.width + Math.max(0, el.clientWidth - corner.width) / 2;
    el.scrollTop += m.top - bounds.top + m.rowH * nowRow - top;
    el.scrollLeft += m.left - bounds.left + m.colW * (todayIdx + .5) - left;
  }
  // Only reposition on opening or changing interval. Clock ticks must leave the user in place.
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    if (scroll.current) {
      el.scrollTo(scroll.current.x, scroll.current.y);
      scroll.current = null;
    } else if (intervalAnchor.current !== null) {
      el.scrollTop = intervalAnchor.current * el.scrollHeight - el.clientHeight / 2;
      intervalAnchor.current = null;
    } else scrollToNow();
  }, [routine.id, routine.step, reviewOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Undo ----------
  const history = useRef<{ past: Routine[]; future: Routine[] }>({ past: [], future: [] });
  const editStart = useRef<Routine | null>(null);
  // Keep the uncut blocks while the time pickers are open. Changing the end
  // twice must only replace the final range, never an intermediate choice.
  const editDraft = useRef<{
    blocks: RoutineBlock[]; rendered: RoutineBlock[]; group: Set<string>;
  } | null>(null);
  const [, bump] = useState(0);
  function commit(next: Routine) {
    const h = history.current;
    h.past.push(live.current); if (h.past.length > 80) h.past.shift();
    h.future = [];
    bump(v => v + 1);
    return onChange(next);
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
  useEffect(() => {
    history.current = { past: [], future: [] };
    editStart.current = null; editDraft.current = null;
    setSelected(null); setEditing(null); setShowStarter(!routine.blocks.length); setMode("arrange");
    bump(v => v + 1);
  }, [routine.id]); // eslint-disable-line react-hooks/exhaustive-deps

  function openEditor(id: string, fresh?: RoutineBlock[], rendered = saved.blocks) {
    const blocks = fresh ?? live.current.blocks;
    // Only days added in this edit follow the label and time pickers together.
    // Reopening a completed range still edits each weekday independently.
    const group = new Set(fresh ? fresh.slice(live.current.blocks.length).map(b => b.id) : [id]);
    editStart.current = fresh ? null : live.current;
    editDraft.current = { blocks, group, rendered };
    setSelected(id); setEditing(id);
  }
  useEffect(() => {
    const draft = editDraft.current;
    if (!editing || !draft || saved.blocks === draft.rendered) return;
    if (JSON.stringify(saved.blocks) === JSON.stringify(draft.rendered)) return;
    // A second pane changed the schedule. Never replay an obsolete draft.
    if (routine.blocks.some(b => b.id === editing)) openEditor(editing);
    else { editStart.current = null; editDraft.current = null; setEditing(null); }
  }, [saved.blocks, editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const closeRef = useRef(() => {});
  const [stableClose] = useState(() => () => closeRef.current());
  function closeEditor() {
    const before = editStart.current;
    if (before && before !== live.current) { history.current.past.push(before); history.current.future = []; }
    editStart.current = null; editDraft.current = null; setEditing(null);
  }
  closeRef.current = closeEditor;
  function updateDraft(blocks: RoutineBlock[]) {
    const draft = editDraft.current;
    if (!draft) return;
    draft.blocks = blocks;
    draft.rendered = onChange({ ...live.current, blocks });
  }
  function patchBlock(change: Partial<RoutineBlock>) {
    const draft = editDraft.current;
    if (!draft) return;
    const { blocks, group } = draft;
    updateDraft([
      ...blocks.filter(x => !group.has(x.id)),
      ...blocks.filter(x => group.has(x.id)).map(x => ({ ...x, ...change })),
    ]);
  }

  // ---------- Routines ----------
  function switchTo(id: string) {
    const target = shelf.find(r => r.id === id);
    if (!target) return;
    onShelf(onGrid(target), [...shelf.filter(r => r.id !== id), routine]);
  }
  function addRoutine(next: Routine) { onShelf(onGrid(next), [...shelf, routine]); }
  function applyStarter(s: Starter, asNew: boolean) {
    const template = s.build();
    const missing = DEFAULT_CATEGORIES.filter(c => !catById.has(c.id) && template.blocks.some(b => b.category === c.id));
    const week = { ...template, categories: [...routine.categories, ...missing] };
    setShowStarter(false);
    if (asNew) { addRoutine({ ...routine, ...week, id: newRoutineId(), title: s.name, log: {}, completed: undefined, targets: {} }); return; }
    if (routine.blocks.length && !confirm(`Replace this routine's blocks with “${s.name}”?`)) return;
    commit({ ...routine, ...week });
  }

  // ---------- Pointer ----------
  function begin(e: ReactPointerEvent, dmode: DragMode, b?: RoutineBlock) {
    if (e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const m = measure(sheet.current, n);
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
    setDrag({ mode: dmode, id: b?.id, copy: dmode === "move" && e.altKey, ox: e.clientX, oy: e.clientY, origin, box: origin, live: false, m });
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
      const block: RoutineBlock = { id: newId(), ...boxTimes(d.box, r), label: "", category: catById.has(lastCategory) ? lastCategory : r.categories[0].id };
      const blocks = explodeDays([...r.blocks, block]);
      const rendered = commit({ ...r, blocks });
      openEditor(block.id, blocks, rendered);
      return;
    }
    const b = r.blocks.find(x => x.id === d.id);
    if (!b) return;
    if (!d.live) {
      openEditor(b.id);
      return;
    }
    const placed = placedBlock(b, d.box, r, d.mode);
    if (d.mode === "w" || d.mode === "e") {
      // Pulling sideways copies the block onto the days it is pulled across.
      let blocks = r.blocks;
      for (let day = d.box.d0; day <= d.box.d1; day++) if (day !== b.day0 && !twinOn(blocks, b, day)) blocks = copyToDay(blocks, b.id, day, newId);
      if (blocks !== r.blocks) commit({ ...r, blocks });
      setSelected(b.id);
      return;
    }
    if (d.copy) {
      if (placed.day0 === b.day0 && placed.start === b.start) return;
      const copy = { ...placed, id: newId() };
      commit({ ...r, blocks: placeRoutineBlock(r.blocks, copy) }); setSelected(copy.id);
    } else {
      commit({ ...r, blocks: placeRoutineBlock(r.blocks, placed) }); setSelected(b.id);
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
        const g = gridPoint(p.m, e.clientX, e.clientY, sheet.current);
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
      const box = isLive ? dragBox(d.mode, d.origin, gridPoint(d.m, d.ox, d.oy), gridPoint(d.m, e.clientX, e.clientY, sheet.current), n) : d.box;
      setDrag({ ...d, live: isLive, box, copy: d.mode === "move" && (d.copy || e.altKey) });
    };
    const up = () => {
      const p = paintRef.current, d = dragRef.current;
      setPaint(null); setDrag(null);
      if (p) paintDone.current(p);
      else if (d) finishRef.current(d);
    };
    const cancel = () => { setPaint(null); setDrag(null); };
    const key = (e: KeyboardEvent) => {
      if (!ownsKeys(e)) return; if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); cancel(); } };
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
    if (dragRef.current || paintRef.current || reviewOpen) return;
    if (editing) { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); closeEditor(); } return; }
    const t = e.target as HTMLElement | null;
    if (t?.closest?.("input, textarea, select, [contenteditable='true'], .rt-pop")) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (t?.closest?.("button") && (k === "enter" || k === " ")) return;
    if (mod && k === "z") { stop(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && k === "y") { stop(); redo(); return; }
    if (!mod && !e.altKey && k === "b") { stop(); setMode(m => m === "paint" ? "arrange" : "paint"); setSelected(null); return; }
    if (mode === "paint") {
      if (k === "escape") { stop(); setMode("arrange"); return; }
      if (k === "e") { stop(); setBrush("erase"); return; }
      const i = Number(k) - 1;
      if (!mod && i >= 0 && i < routine.categories.length) { stop(); setBrush(routine.categories[i].id); }
      return;
    }
    const r = live.current, b = selected ? r.blocks.find(x => x.id === selected) : undefined;
    if (!b) return;
    const box = blockBox(b, r), place = (x: GridBox, mode: DragMode = "move") => placedBlock(b, x, r, mode);
    const arrows: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
    if (arrows[k]) {
      stop();
      const [dx, dy] = arrows[k];
      const next = !e.shiftKey ? dragBox("move", box, { col: 0, row: 0 }, { col: dx, row: dy }, n)
        : dy ? dragBox("s", box, { col: 0, row: 0 }, { col: 0, row: box.r1 + dy }, n)
        : dragBox("e", box, { col: 0, row: 0 }, { col: box.d1 + dx + .5, row: 0 }, n);
      commit({ ...r, blocks: placeRoutineBlock(r.blocks, place(next, e.shiftKey ? (dy ? "s" : "e") : "move")) });
    } else if (k === "delete" || k === "backspace") {
      stop(); commit({ ...r, blocks: r.blocks.filter(x => x.id !== b.id) }); setSelected(null);
    } else if (mod && k === "d") {
      stop();
      // Duplicate on the next day, or directly below on Sunday. Never
      // clamp the copy onto its own source at the end of the sheet.
      const copy = b.day0 < 6
        ? { ...b, day0: b.day0 + 1, day1: b.day0 + 1, id: newId() }
        : { ...b, start: b.end, end: b.end + (b.end - b.start), id: newId() };
      if (copy.end > r.to || twinOn(r.blocks, copy, copy.day0)) return;
      commit({ ...r, blocks: placeRoutineBlock(r.blocks, copy) }); setSelected(copy.id);
    } else if (k === "enter") {
      stop();
      openEditor(b.id);
    } else if (k === "escape") {
      stop(); setSelected(null);
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => ownsKeys(e) && keyRef.current(e);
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
  const editingBlock = editing ? routine.blocks.find(b => b.id === editing) : undefined;
  // Preview the same cuts as the eventual drop. Nothing is saved during a drag.
  const original = drag?.id ? routine.blocks.find(b => b.id === drag.id) : undefined;
  const preview = drag?.live ? (original
    ? placedBlock(original, drag.box, routine, drag.mode)
    : { ...boxTimes(drag.box, routine), category: lastCategory, id: "", label: "" }) : null;
  const ghost = preview && (!original || drag?.copy) ? preview : null;
  const visibleBlocks = preview
    ? resolveRoutineBlocks(ghost ? routine.blocks : routine.blocks.filter(b => b.id !== original?.id), [preview])
    : paint ? paintCells(routine, paint.cells, null, () => "") : routine.blocks;
  if (preview && original && !ghost) visibleBlocks.push(original);
  // Keep the pointer clear of the title and checkmark. In a very short
  // appointment it sits beside the label, still at the exact minute.
  const shownBlock = (b: RoutineBlock) => preview && !ghost && b === original ? preview : b;
  const active = visibleBlocks.map(shownBlock).find(b =>
    b.day0 <= todayIdx && b.day1 >= todayIdx && b.start <= nowMins && nowMins < b.end);
  const elapsed = active ? pixels(nowMins - active.start) : 0;
  const remaining = active ? pixels(active.end - nowMins) : 0;
  const marker = !active || elapsed >= 46 ? "line" : remaining >= 31 ? "above" : elapsed >= 28 ? "below" : "beside";
  const ghostColor = drag?.mode === "make" ? catById.get(lastCategory)?.color
    : catById.get(routine.blocks.find(b => b.id === drag?.id)?.category ?? "")?.color;
  const badge = preview ? (() => {
    const { day0, day1, start, end } = preview;
    const days = day0 === day1 ? DAY_NAMES[day0] : `${SHORT[day0]} – ${SHORT[day1]}`;
    return `${days} · ${rangeText(preview, hour24)} · ${lengthText(end - start)}`;
  })() : "";
  const percent = (minutes: number) => `${minutes / (routine.step * n) * 100}%`;
  const position = (b: RoutineBlock) => ({
    gridRow: "2 / -1", gridColumn: `${b.day0 + 2} / ${b.day1 + 3}`,
    top: percent(b.start - routine.from), height: `calc(${percent(b.end - b.start)} - 2px)`,
  });
  const nameOf = (b: RoutineBlock) => b.label || catById.get(b.category)?.name || "Untitled";

  if (reviewOpen) return (
    <RoutineDashboard routine={routine} hour24={hour24} onChange={commit} onClose={() => setReviewOpen(false)} />
  );

  return (
    <div className="rt-wrap" data-layout="week" data-mode={mode} data-drag={drag?.live ? (drag.copy ? "copy" : drag.mode) : paint ? "paint" : undefined}>
      <div className="rt-bar-top">
        <RoutineMenu active={routine} shelf={shelf} onSwitch={switchTo} onRename={title => onChange({ ...routine, title })}
          onNew={() => addRoutine({ ...routine, id: newRoutineId(), title: "New routine", from: 0, to: DAY_MIN, blocks: [], log: {}, completed: undefined, targets: {} })}
          onDuplicate={() => addRoutine({ ...routine, id: newRoutineId(), title: `${routine.title} copy`, log: {}, completed: undefined })}
          onDelete={() => { const [first, ...rest] = shelf; if (first) onShelf(first, rest); }}
          onStarter={s => applyStarter(s, routine.blocks.length > 0)} />

        <RoutineCountdown routine={routine} hour24={hour24} />

        <div className="rt-actions">
          <button type="button" className="rt-dashboard" onClick={() => {
            if (sheet.current) scroll.current = { x: sheet.current.scrollLeft, y: sheet.current.scrollTop };
            setReviewOpen(true);
          }}><ChartColumn size={15} />Dashboard</button>
          <SheetSettings routine={routine} hour24={hour24}
            onChange={change => {
              if (change.alerts) void ensureNotificationPermission();
              const el = sheet.current;
              if (change.step && el) intervalAnchor.current = (el.scrollTop + el.clientHeight / 2) / el.scrollHeight;
              commit({ ...routine, ...change });
            }}
            onUndo={history.current.past.length ? undo : undefined} onRedo={history.current.future.length ? redo : undefined}
            onPaint={() => { setMode("paint"); setSelected(null); setShowStarter(false); }}
            onClear={() => { commit({ ...routine, blocks: [] }); setSelected(null); setShowStarter(false); }} />
        </div>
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

      <div className="rt-body">
        <div className="rt-paper">
          <div className="rt-sheet" ref={sheet} onPointerDown={onSheetDown} data-step={routine.step}
            role="region" aria-label="Weekly routine" tabIndex={0}
            style={{ gridTemplateRows: `var(--rt-head) repeat(${n}, minmax(${rowHeight}px, 1fr))` }}>
            <div className="rt-corner"><button type="button" title="Scroll to the current time" onClick={scrollToNow}>Now</button></div>
            {days.map(d => <div key={d} className="rt-day" data-today={d === todayIdx || undefined} style={{ gridColumn: d + 2 }}>
              {SHORT[d]} <time dateTime={dates[d]}>{Number(dates[d].slice(-2))}</time>
            </div>)}

            {times.map((t, row) => (
              <div key={`t${t}`} className="rt-time" style={{ gridRow: row + 2 }} data-first={row === 0 || undefined}>
                {(t % 60 === 0 || row === 0) && Math.abs(pixels(t - nowMins) + (row === 0 ? 9 : 0)) > 25 && <span>{timeLabel(t, hour24)}{t >= DAY_MIN && " +1"}</span>}
              </div>
            ))}
            {times.flatMap((t, row) => days.map((day, i) => (
              <div key={`c${day}-${row}`} className="rt-cell" data-spill={t === DAY_MIN || undefined} data-hour={t % 60 === 0 || undefined} data-cell={`${day},${row}`} style={{ gridRow: row + 2, gridColumn: i + 2 }} />
            )))}

            <div className="rt-todaycol" style={{ gridRow: `2 / ${n + 2}`, gridColumn: todayIdx + 2 }} />

            {visibleBlocks.map(b => {
              if (b.end <= routine.from || b.start >= routine.to) return null;
              const moving = !!preview && !ghost && b === original;
              const shown = shownBlock(b);
              const date = dates[b.day0];
              const done = isBlockDone(routine, date, b);
              const canCheck = date < today || (date === today && b.start < DAY_MIN);
              const title = `${nameOf(b)} · ${rangeText(shown, hour24)}`;
              const tall = (shown.end - shown.start) / routine.step;
              return (
                <div key={b.id} data-block={b.id} className="rt-block" data-big={tall >= 5 || undefined}
                  data-short={tall <= (routine.step === 60 ? .6 : 1) || undefined}
                  data-selected={selected === b.id || undefined} data-moving={moving || undefined}
                  data-now={shown === active ? marker : undefined} data-done={done || undefined}
                  data-tiny={pixels(shown.end - shown.start) < 21 || undefined}
                  style={{
                    ...position(shown),
                    "--marker": shown === active ? `${(nowMins - shown.start) / (shown.end - shown.start) * 100}%` : undefined,
                    "--k": catById.get(b.category)?.color ?? "#999",
                  } as CSSProperties}
                  onPointerDown={e => begin(e, "move", b)} title={title}>
                  <button type="button" className="rt-edit-block" aria-label={`Edit ${DAY_NAMES[b.day0]} ${title}`}
                    onClick={e => { if (e.detail === 0) openEditor(b.id); }}>
                    <span>{nameOf(b)}</span>
                    {(tall >= 2 || (routine.step === 60 && tall >= 1)) &&
                      (shown !== active || marker === "line" || (marker === "above" && remaining >= 48)) && <small>{rangeText(shown, hour24)}</small>}
                  </button>
                  {mode === "arrange" && canCheck && (
                    <button type="button" className="rt-tick" aria-pressed={done} aria-label={`Complete ${nameOf(b)} on ${date}`}
                      title={done ? "Mark incomplete" : "Mark complete"}
                      onPointerDown={e => e.stopPropagation()}
                      onClick={() => { setSelected(null); commit(setBlockDone(routine, date, b, !done)); }}>
                      <Check size={12} strokeWidth={2.5} />
                    </button>
                  )}
                  {mode === "arrange" && EDGES.map(h => <i key={h} className={`rt-h is-${h}`} onPointerDown={e => begin(e, h, b)} />)}
                </div>
              );
            })}

            <div className="rt-nowclock" style={{ gridRow: "2 / -1", gridColumn: 1 }}>
              <time style={{ top: `clamp(12px, ${percent(nowMins)}, 100% - 12px)` }}
                aria-label={`Current time, ${timeLabel(nowMins, hour24)}`}>{timeLabel(nowMins, hour24)}</time>
            </div>
            <div className="rt-nowline" data-mode={marker} style={{ gridRow: "2 / -1", gridColumn: todayIdx + 2 }} aria-hidden="true">
              <i style={{ top: percent(nowMins) }} />
            </div>

            {paint && [...paint.cells].map(k => {
              const [d, r] = k.split(",").map(Number);
              return <div key={`p${k}`} className="rt-paint" data-erase={brush === "erase" || undefined}
                style={{ gridRow: r + 2, gridColumn: d + 2, "--k": catById.get(brush)?.color ?? "#999" } as CSSProperties} />;
            })}

            {ghost && <div className="rt-ghost" style={{ ...position(ghost), "--k": ghostColor ?? "#999" } as CSSProperties} />}

          </div>
          {showStarter && !routine.blocks.length && mode === "arrange" && (
            <StarterPicker onStarter={s => applyStarter(s, false)} onBlank={() => setShowStarter(false)} />
          )}

          <Legend categories={routine.categories} minutes={minutes} targets={routine.targets}
            onChange={categories => onChange({ ...routine, categories })}
            onRemove={id => commit({ ...routine, categories: routine.categories.filter(c => c.id !== id), blocks: routine.blocks.filter(b => b.category !== id) })} />
        </div>

      </div>

      {mode === "paint" && <p className="rt-foot">Drag across squares to paint. 1–9 pick a colour, E rubs out, Esc stops.</p>}

      {badge && <div className="rt-badge">{badge}</div>}

      {editingBlock && editing && (
        <BlockEditor block={editingBlock} categories={routine.categories} hour24={hour24} times={times} step={routine.step} to={routine.to}
          onDays={new Set(DAY_NAMES.map((_, d) => d).filter(d => d === editingBlock.day0 || !!twinOn(routine.blocks, editingBlock, d)))}
          onToggleDay={day => {
            const r = live.current, b = r.blocks.find(x => x.id === editing), twin = b && twinOn(r.blocks, b, day);
            const draft = editDraft.current;
            if (!b || !draft || day === b.day0) return;
            if (twin) {
              draft.group.delete(twin.id);
              updateDraft(draft.blocks.filter(x => x.id !== twin.id));
            } else {
              const id = newId();
              draft.group.add(id);
              updateDraft([...draft.blocks, { ...b, id, day0: day, day1: day }]);
            }
          }}
          onChange={change => { patchBlock(change); if (change.category) setLastCategory(change.category); }}
          onDelete={() => {
            const r = live.current;
            const draft = editDraft.current;
            if (!draft) return;
            const blocks = draft.blocks.filter(b => !draft.group.has(b.id));
            editStart.current = null; editDraft.current = null;
            commit({ ...r, blocks }); setEditing(null); setSelected(null);
          }}
          onClose={stableClose} />
      )}
    </div>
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
      <button type="button" className="rt-key-add" aria-label="Add a category" title="Add a category"
        onClick={() => onChange([...categories, { id: newId(), name: "New", color: ["#e5cb6e", "#ec9cab", "#7fbbe8", "#b59de8", "#95c9a2"][categories.length % 5] }])}>
        <Plus size={12} /></button>
    </div>
  );
}

function BlockEditor({ block, categories, hour24, times, step, to, onDays, onToggleDay, onChange, onDelete, onClose }: {
  block: RoutineBlock; categories: RoutineCategory[]; hour24: boolean; times: number[]; step: number; to: number;
  /** The days that have this same block. */ onDays: ReadonlySet<number>; onToggleDay: (day: number) => void; onChange: (c: Partial<RoutineBlock>) => void; onDelete: () => void; onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, [block.id]);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    const t = window.setTimeout(() => window.addEventListener("pointerdown", away, true), 0);
    return () => { window.clearTimeout(t); window.removeEventListener("pointerdown", away, true); };
  }, [onClose]);
  const starts = [...new Set([...times, block.start])].sort((a, b) => a - b);
  const ends = [...new Set([...times.slice(1), block.end, to])].sort((a, b) => a - b);
  const label = (t: number) => timeLabel(t, hour24) + (t >= DAY_MIN ? " +1" : "");
  return (
    <div className="rt-editor" ref={box} role="dialog" aria-label="Edit block" onKeyDown={e => e.stopPropagation()}>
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
        <select aria-label="Starts" value={block.start} onChange={e => { const s = Number(e.target.value); onChange({ start: s, end: block.end > s ? block.end : Math.min(to, s + step) }); }}>
          {starts.map(t => <option key={t} value={t}>{label(t)}</option>)}
        </select>
        <span>to</span>
        <select aria-label="Ends" value={block.end} onChange={e => onChange({ end: Number(e.target.value) })}>
          {ends.filter(t => t > block.start).map(t => <option key={t} value={t}>{label(t)}</option>)}
        </select>
      </div>
      <footer>
        <button type="button" className="rt-editor-delete" onClick={onDelete}><Trash2 size={13} /> Delete</button>
        <button type="button" className="rt-editor-done" onClick={onClose}>Done</button>
      </footer>
    </div>
  );
}
