// The whiteboard: an endless, quiet page for drawing, shapes, text and notes.
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as RPointerEvent } from "react";
import { AlignCenter, AlignLeft, AlignRight, ArrowLeft, ArrowLeftRight, Bold, Check, Copy, Italic, Maximize2, Minus, Plus, Redo2, Trash2, Undo2 } from "lucide-react";
import { useWindowCloseSave } from "../lib/windowCloseSave";
import { confirmRemoval } from "../components/HoldDelete";
import {
  DEFAULT_LINK, MAX_Z, MIN_Z, TEXT_STEPS, attachAt, boundsOf, paintOf, clamp, portAt, portsOf, fitView, freeEnds, hits, linkGeometry, moveItem, newBoard, penWidth, removeItems, thin, toWorld, topItemAt, uid, zoomAt,
  type Anchor, type Board, type Dash, type Shape, type Link, type BoardMeta, type Box, type Item, type Pen, type Pt, type ShapeKind, type TextAlign, type TextFont,
} from "./model";
import { eraseBoard, loadBoard, loadIndex, saveBoard, saveIndex } from "./storage";
import { FONT_STACKS, boardPng, penColor, stickyFill, stickyInk, svgOf } from "./svg";
import { Swatches, Toolbar, type TextKind, type Tool } from "./Toolbar";
import { Inked } from "./Inked";
import { LinkControls, type LinkStyle } from "./LinkControls";
import { Minimap } from "./Minimap";
import { ShapeControls } from "./ShapeControls";
import { PAPER_COLOR, PAPER_LIST, PAPER_NAMES, darkPaper, parseKept, wordStyleOf, type Kept, type Paint, type Paper, type WordStyle } from "./style";
import "./board.css";

const LAST = "marginant.board.last";
const KEPT = "marginant.board.style";
const readKept = (): Kept => { try { return parseKept(localStorage.getItem(KEPT)); } catch { return parseKept(null); } };
const STICKY_W = 200, STICKY_H = 84;
type Words = Extract<Item, { t: "text" | "sticky" }>;

type Gesture =
  | { k: "pan"; sx: number; sy: number; vx: number; vy: number }
  | { k: "pen"; pts: Pt[]; at: number; p: number; cx: number; cy: number }
  | { k: "shape"; x0: number; y0: number }
  | { k: "erase"; snap: Item[]; changed: boolean }
  | { k: "drag"; last: Pt; snap: Item[]; moved: boolean; from: Pt }
  | { k: "marquee"; x0: number; y0: number; base: string[] }
  | { k: "resize"; id: string; snap: Item[]; moved: boolean }
  | { k: "link"; a: Anchor }
  | { k: "linkend"; id: string; which: "a" | "b"; snap: Item[]; moved: boolean }
  | { k: "bend"; id: string; snap: Item[]; moved: boolean };

const FONTS: { id: TextFont; label: string }[] = [{ id: "sans", label: "Sans" }, { id: "serif", label: "Serif" }, { id: "mono", label: "Mono" }, { id: "hand", label: "Print" }, { id: "ink", label: "Ink pen" }];
const ALIGNS: TextAlign[] = ["left", "center", "right"];

export function Whiteboard({ onClose }: { onClose: () => void }) {
  const [metas, setMetas] = useState<BoardMeta[]>([]);
  const [board, setBoard] = useState<Board | null>(null);
  const boardRef = useRef<Board | null>(null);
  boardRef.current = board;

  // The tools come back the way they were left: colour, pen, shape and how text was last set.
  const [kept0] = useState(readKept);
  const [tool, setToolState] = useState<Tool>("pen");
  const [pen, setPen] = useState<Pen>(kept0.pen);
  const [shape, setShape] = useState<ShapeKind>(kept0.shape);
  const [paint, setPaint] = useState<Paint>(kept0.paint);
  const [dash, setDash] = useState<Dash>(kept0.dash);
  const [textKind, setTextKind] = useState<TextKind>("text");
  const [color, setColor] = useState(kept0.color);
  const [sizes, setSizes] = useState(kept0.sizes);
  const [shapeSize, setShapeSize] = useState(kept0.shapeSize);
  const [textStyle, setTextStyle] = useState<WordStyle>(kept0.text);
  const [noteStyle, setNoteStyle] = useState<WordStyle>(kept0.note);
  useEffect(() => {
    const kept: Kept = { color, pen, sizes, shape: shape === "arrow" ? "rect" : shape, paint, dash, shapeSize, text: textStyle, note: noteStyle };
    try { localStorage.setItem(KEPT, JSON.stringify(kept)); } catch { /* not remembered */ }
  }, [color, pen, sizes, shape, paint, dash, shapeSize, textStyle, noteStyle]);
  const [cardOpen, setCardOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => { try { return localStorage.getItem("marginant.board.tools") === "0"; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem("marginant.board.tools", collapsed ? "0" : "1"); } catch { /* not remembered */ } }, [collapsed]);
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const selRef = useRef<string[]>([]);
  selRef.current = sel;
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Item | null>(null);
  const [marquee, setMarquee] = useState<[number, number, number, number] | null>(null);
  const [toast, setToast] = useState("");
  const [spaceDown, setSpaceDown] = useState(false);
  const [panning, setPanning] = useState(false);
  const [area, setArea] = useState({ w: 0, h: 0 });
  const [themeDark, setDark] = useState(false);
  const paper: Paper = board?.paper ?? "grid";
  // A coloured page decides for itself whether ink goes light; the others follow the theme.
  const dark = PAPER_COLOR[paper] ? darkPaper(paper) : themeDark;
  const setPaper = (next: Paper) => setBoard(b => (b ? { ...b, paper: next } : b));
  const [fmtColors, setFmtColors] = useState(false);
  const [lk, setLk] = useState<LinkStyle>(DEFAULT_LINK);
  const [snapId, setSnapId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const coords = useRef<HTMLSpanElement>(null);
  const [, bump] = useReducer((n: number) => n + 1, 0);

  const root = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const past = useRef<Item[][]>([]);
  const future = useRef<Item[][]>([]);
  const editPrev = useRef<{ items: Item[]; isNew: boolean } | null>(null);
  const saveTimer = useRef<number>(0);
  const centred = useRef(false);

  const size = tool === "shape" ? shapeSize : sizes[pen];
  const setSize = (n: number) => (tool === "shape" ? setShapeSize(n) : setSizes(s => ({ ...s, [pen]: n })));

  const say = useCallback((text: string) => { setToast(text); window.setTimeout(() => setToast(t => (t === text ? "" : t)), 2200); }, []);

  // ---- saving ---------------------------------------------------------------------------------
  const flush = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(saveTimer.current);
    const b = boardRef.current;
    if (!b) return true;
    try {
      await saveBoard(b);
      // The list is read fresh, so a board made elsewhere (a skill tree from the helper) is never dropped from it.
      const list = await loadIndex();
      const meta = { id: b.id, title: b.title, updated: Date.now() };
      const next = list.some(m => m.id === b.id) ? list.map(m => (m.id === b.id ? meta : m)) : [...list, meta];
      await saveIndex(next);
      setMetas(next);
      return true;
    } catch { return false; }
  }, []);

  const settle = useCallback(async () => {
    // A note still being typed is saved by leaving the field first.
    (document.activeElement as HTMLElement | null)?.blur?.();
    await new Promise(r => window.setTimeout(r, 30));
    return flush();
  }, [flush]);

  useWindowCloseSave(settle);
  useEffect(() => () => { window.clearTimeout(saveTimer.current); void flush(); }, [flush]);
  useEffect(() => {
    if (!board) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void flush(), 700);
    try { localStorage.setItem(LAST, board.id); } catch { /* not remembered */ }
  }, [board, flush]);

  // ---- opening --------------------------------------------------------------------------------
  const open = useCallback(async (id: string | null) => {
    let list = await loadIndex();
    const last = id ?? (() => { try { return localStorage.getItem(LAST); } catch { return null; } })();
    const target = list.find(m => m.id === last) ?? [...list].sort((a, b) => b.updated - a.updated)[0];
    let b = target ? await loadBoard(target.id) : null;
    if (!b) {
      b = target ? { ...newBoard(target.title), id: target.id } : newBoard();
      if (!target) list = [...list, { id: b.id, title: b.title, updated: b.updated }];
      await saveBoard(b);
      await saveIndex(list);
    }
    past.current = []; future.current = [];
    centred.current = b.view.x !== 0 || b.view.y !== 0;
    setSel([]); setEditing(null); setDraft(null); setMetas(list); setBoard(b); bump();
  }, []);
  const started = useRef(false);
  useEffect(() => { if (started.current) return; started.current = true; void open(null); }, [open]);

  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setArea({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setArea({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [board === null]);

  useEffect(() => {
    if (!board || centred.current || !area.w) return;
    centred.current = true;
    setBoard(b => (b ? { ...b, view: b.items.length ? fitView(b.items, area.w, Math.max(200, area.h - 150)) : { x: area.w / 2, y: area.h / 2, z: 1 } } : b));
  }, [board, area]);

  // ---- editing the items ----------------------------------------------------------------------
  const setItems = useCallback((fn: (items: Item[]) => Item[]) => setBoard(b => (b ? { ...b, items: fn(b.items) } : b)), []);
  const setView = useCallback((fn: (v: Board["view"]) => Board["view"]) => setBoard(b => (b ? { ...b, view: fn(b.view) } : b)), []);
  const remember = useCallback((prev: Item[]) => { past.current.push(prev); if (past.current.length > 120) past.current.shift(); future.current = []; bump(); }, []);
  const change = useCallback((fn: (items: Item[]) => Item[]) => { const b = boardRef.current; if (!b) return; remember(b.items); setItems(fn); }, [remember, setItems]);

  const undo = useCallback(() => {
    const prev = past.current.pop(), b = boardRef.current;
    if (!prev || !b) return;
    future.current.push(b.items); setItems(() => prev); setSel(s => s.filter(id => prev.some(i => i.id === id))); bump();
  }, [setItems]);
  const redo = useCallback(() => {
    const next = future.current.pop(), b = boardRef.current;
    if (!next || !b) return;
    past.current.push(b.items); setItems(() => next); bump();
  }, [setItems]);

  const setTool = (t: Tool) => { setToolState(t); if (t !== "select") setSel([]); setMenuOpen(false); setFmtColors(false); };

  /** The colour in hand. With strokes or shapes selected, it recolours them too. */
  const recolor = (c: string) => {
    setColor(c);
    if (tool === "select" && sel.length) change(items => items.map(i => (sel.includes(i.id) ? { ...i, color: c } : i)));
  };
  const removeSelected = () => { if (!sel.length) return; change(items => removeItems(items, new Set(sel))); setSel([]); };
  const duplicate = () => {
    const b = boardRef.current; if (!b || !sel.length) return;
    const copies = b.items.filter(i => sel.includes(i.id)).map(i => ({ ...moveItem(i, 28, 28), id: uid() }) as Item);
    change(items => [...items, ...copies]); setSel(copies.map(c => c.id));
  };

  const finishEdit = (id: string, text: string) => {
    const prev = editPrev.current; editPrev.current = null; setEditing(null);
    const b = boardRef.current; if (!b || !prev) return;
    const was = prev.items.find(i => i.id === id);
    if (!text.trim()) {
      setItems(items => items.filter(i => i.id !== id));
      if (!prev.isNew) remember(prev.items);
      return;
    }
    if (prev.isNew || (was && (was.t === "text" || was.t === "sticky") && was.text !== text)) remember(prev.items);
    setItems(items => items.map(i => (i.id === id && (i.t === "text" || i.t === "sticky") ? { ...i, text } : i)));
  };
  const startEdit = (it: Item, isNew = false, prevItems?: Item[]) => {
    editPrev.current = { items: prevItems ?? boardRef.current?.items ?? [], isNew };
    setSel([it.id]); setEditing(it.id);
  };
  /** Ends the note being typed, even if its field never got focus, so nothing is left behind empty. */
  const commitEditing = () => {
    const id = editing;
    if (!id) return;
    const ta = root.current?.querySelector<HTMLTextAreaElement>("textarea.is-editing");
    finishEdit(id, ta?.value ?? "");
  };

  const addAt = (x: number, y: number, kind: TextKind) => {
    const b = boardRef.current; if (!b) return;
    commitEditing();
    const it: Item = kind === "sticky"
      ? { id: uid(), t: "sticky", color, x: x - STICKY_W / 2, y: y - 24, w: STICKY_W, h: STICKY_H, text: "", ...noteStyle }
      : { id: uid(), t: "text", color, x, y: y - textStyle.size * 0.7, w: 60, text: "", ...textStyle };
    const prev = b.items;
    setItems(items => [...items, it]);
    startEdit(it, true, prev);
  };

  // ---- view -----------------------------------------------------------------------------------
  const centreZoom = (factor: number) => setView(v => zoomAt(v, area.w / 2, area.h / 2, factor));
  // The dock sits along the bottom, so the picture is fitted into the space above it.
  const fit = () => { const b = boardRef.current; if (b) setView(() => fitView(b.items, area.w, Math.max(200, area.h - 150))); };

  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
      const unit = e.deltaMode === 1 ? 32 : 1;
      const mouseWheel = e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 40 && !e.ctrlKey;
      if (e.ctrlKey || e.metaKey || mouseWheel) setView(v => zoomAt(v, sx, sy, Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0014))));
      else setView(v => ({ ...v, x: v.x - e.deltaX * unit, y: v.y - e.deltaY * unit }));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [setView, board === null]);

  // ---- keyboard -------------------------------------------------------------------------------
  useEffect(() => {
    const typing = (e: Event) => !!(e.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable='true']");
    const down = (e: KeyboardEvent) => {
      if (typing(e)) return;
      const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
      if (k === " ") { e.preventDefault(); setSpaceDown(true); return; }
      if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (mod && k === "y") { e.preventDefault(); redo(); return; }
      if (mod && k === "a") { e.preventDefault(); setToolState("select"); setSel((boardRef.current?.items ?? []).map(i => i.id)); return; }
      if (mod && k === "d") { e.preventDefault(); duplicate(); return; }
      if (mod) return;
      if (k === "escape") { if (menuOpen) setMenuOpen(false); else setSel([]); return; }
      if (k === "delete" || k === "backspace") { e.preventDefault(); removeSelected(); return; }
      if (k.startsWith("arrow") && selRef.current.length) {
        e.preventDefault();
        const step = e.shiftKey ? 20 : 4, dx = k === "arrowleft" ? -step : k === "arrowright" ? step : 0, dy = k === "arrowup" ? -step : k === "arrowdown" ? step : 0;
        change(items => items.map(i => (selRef.current.includes(i.id) ? moveItem(i, dx, dy) : i)));
        return;
      }
      const map: Record<string, Tool> = { v: "select", h: "move", e: "eraser", p: "pen", s: "shape", t: "text", a: "arrow" };
      if (map[k]) { setTool(map[k]); setCardOpen(["pen", "shape", "text", "arrow"].includes(map[k])); return; }
      if (k === "0") fit();
      if (k === "=" || k === "+") centreZoom(1.25);
      if (k === "-") centreZoom(0.8);
    };
    const up = (e: KeyboardEvent) => { if (e.key === " ") setSpaceDown(false); };
    window.addEventListener("keydown", down); window.addEventListener("keyup", up);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); };
  });

  useEffect(() => {
    if (!menuOpen) return;
    const away = (e: MouseEvent) => { if (!(e.target as Element).closest(".wb-pop, [aria-label='Boards and more']")) setMenuOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [menuOpen]);

  useEffect(() => { root.current?.focus({ preventScroll: true }); }, [board === null]);

  // The field takes focus a moment after the click that made it, so that click cannot take focus straight back.
  useEffect(() => {
    if (!editing) return;
    const t = window.setTimeout(() => root.current?.querySelector<HTMLTextAreaElement>("textarea.is-editing")?.focus(), 60);
    return () => window.clearTimeout(t);
  }, [editing]);

  // The page's own light or dark follows the app theme.
  useEffect(() => {
    const read = () => {
      // The theme's own colour is read, not the painted one, because the paint can still be fading to it.
      if (!root.current) return;
      const css = getComputedStyle(root.current), raw = (css.getPropertyValue("--bg-canvas") || css.backgroundColor).trim();
      const hex = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
      const m = hex ? (hex[1].length === 3 ? hex[1].split("").map(c => parseInt(c + c, 16)) : [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16))) : raw.match(/[\d.]+/g);
      if (m) setDark((0.2126 * +m[0] + 0.7152 * +m[1] + 0.0722 * +m[2]) < 110);
    };
    read();
    const mo = new MutationObserver(read);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-scheme", "class"] });
    return () => mo.disconnect();
  }, [board === null]);

  // ---- text sizes follow the words ------------------------------------------------------------
  // Text that has not been sized by hand takes the width of what is written; its measured size is kept for picking and export.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !board) return;
    const fixes = new Map<string, { w?: number; h: number }>();
    el.querySelectorAll<HTMLElement>(".wb-text[data-id]:not(.is-editing)").forEach(node => {
      const it = board.items.find(i => i.id === node.dataset.id);
      if (!it || it.t !== "text") return;
      const w = node.offsetWidth, h = node.offsetHeight;
      const wrong = (!it.fixed && Math.abs(w - it.w) > 1.5) || Math.abs(h - (it.h ?? 0)) > 1.5;
      if (wrong && w > 0) fixes.set(it.id, { w: it.fixed ? undefined : w, h });
    });
    const t = el.querySelector<HTMLTextAreaElement>("textarea.is-editing");
    if (t) { t.style.height = "auto"; t.style.height = `${t.scrollHeight}px`; }
    if (fixes.size) setItems(items => items.map(i => { const f = fixes.get(i.id); return f && i.t === "text" ? { ...i, h: f.h, ...(f.w !== undefined ? { w: f.w } : {}) } : i; }));
  }, [board?.items, editing, setItems]);

  // ---- pointer --------------------------------------------------------------------------------
  const local = (e: { clientX: number; clientY: number }): Pt => { const r = surface.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const worldOf = (e: { clientX: number; clientY: number }): Pt => { const [sx, sy] = local(e); return toWorld(boardRef.current!.view, sx, sy); };

  const eraseAt = (g: Extract<Gesture, { k: "erase" }>, wx: number, wy: number) => {
    const b = boardRef.current!, reach = 10 / b.view.z;
    let items = b.items, hit = topItemAt(items, wx, wy, reach);
    while (hit) { const id = hit.id; items = removeItems(items, new Set([id])); g.changed = true; hit = topItemAt(items, wx, wy, reach); }
    if (items !== b.items) setItems(() => items);
  };

  /** Where an arrow end lands: on a port if one is close, on the item if it is over one, otherwise free. */
  const anchorAt = (list: Item[], wx: number, wy: number, z: number, not?: string): Anchor => {
    const p = portAt(list, wx, wy, 16 / z, not);
    if (p) return { x: wx, y: wy, id: p.item.id, side: p.side };
    const t = attachAt(list, wx, wy, 8 / z, not);
    return t ? { x: wx, y: wy, id: t.id } : { x: wx, y: wy };
  };

  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    const b = boardRef.current;
    if (!b || e.button === 2) return;
    setMenuOpen(false); setFmtColors(false);
    if (tool !== "text") commitEditing();
    surface.current!.setPointerCapture(e.pointerId);
    const [sx, sy] = local(e), [wx, wy] = toWorld(b.view, sx, sy);
    if (e.button === 1 || spaceDown || tool === "move") { gesture.current = { k: "pan", sx, sy, vx: b.view.x, vy: b.view.y }; setPanning(true); return; }
    if (tool === "pen") {
      setBusy(true);
      const real = e.pointerType === "pen" && e.pressure > 0;
      const p = real ? clamp(0.3 + 0.7 * e.pressure, 0.3, 1) : 0.55;
      gesture.current = { k: "pen", pts: [[wx, wy, p]], at: e.timeStamp, p, cx: e.clientX, cy: e.clientY };
      setDraft({ id: "draft", t: "stroke", pen, color, size, pts: [[wx, wy, p]] });
    } else if (tool === "shape") {
      setBusy(true);
      gesture.current = { k: "shape", x0: wx, y0: wy };
    } else if (tool === "arrow") {
      setBusy(true); setSel([]);
      const a = anchorAt(b.items, wx, wy, b.view.z);
      gesture.current = { k: "link", a };
      setDraft({ id: "draft", t: "link", ...lk, a, b: { x: wx, y: wy }, bend: lk.route === "curve" ? 0.35 : 0 });
    } else if (tool === "text") {
      addAt(wx, wy, textKind);
    } else if (tool === "eraser") {
      setBusy(true);
      const g: Extract<Gesture, { k: "erase" }> = { k: "erase", snap: b.items, changed: false };
      gesture.current = g; eraseAt(g, wx, wy);
    } else {
      const hit = topItemAt(b.items, wx, wy, 6 / b.view.z);
      if (hit) {
        const ids = e.shiftKey ? (sel.includes(hit.id) ? sel.filter(i => i !== hit.id) : [...sel, hit.id]) : sel.includes(hit.id) ? sel : [hit.id];
        setSel(ids);
        // Arrows that are dragged along with other things come loose from anything that stays behind.
        const chosen = new Set(ids);
        if (ids.some(id => b.items.find(i => i.id === id)?.t === "link")) {
          setItems(list => list.map(i => (i.t === "link" && chosen.has(i.id) ? freeEnds(i, list, chosen) : i)));
        }
        gesture.current = { k: "drag", last: [wx, wy], snap: b.items, moved: false, from: [sx, sy] };
      } else {
        if (!e.shiftKey) setSel([]);
        gesture.current = { k: "marquee", x0: sx, y0: sy, base: e.shiftKey ? sel : [] };
        setMarquee([sx, sy, sx, sy]);
      }
    }
  };

  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    const b = boardRef.current;
    if (!b) return;
    const [sx, sy] = local(e);
    if (ring.current) ring.current.style.transform = `translate(${sx}px, ${sy}px) translate(-50%, -50%)`;
    const g = gesture.current;
    const [wx, wy] = toWorld(b.view, sx, sy);
    if (coords.current) coords.current.textContent = `${Math.round(wx)}, ${Math.round(wy)}`;
    if (!g) {
      // With the arrow tool in hand, the item under the pointer shows its ports.
      if (tool === "arrow") { const id = attachAt(b.items, wx, wy, 10 / b.view.z)?.id ?? null; setHoverId(h => (h === id ? h : id)); }
      return;
    }
    if (g.k === "pan") { setView(v => ({ ...v, x: g.vx + (sx - g.sx), y: g.vy + (sy - g.sy) })); return; }
    if (g.k === "pen") {
      const evs = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [];
      const rect = surface.current!.getBoundingClientRect();
      for (const ev of evs.length ? evs : [e.nativeEvent]) {
        const dt = Math.max(1, ev.timeStamp - g.at), speed = Math.hypot(ev.clientX - g.cx, ev.clientY - g.cy) / dt;
        // A real pen reports its pressure. A mouse draws thinner the faster it moves, as ink does.
        const target = ev.pointerType === "pen" && ev.pressure > 0 ? clamp(0.3 + 0.7 * ev.pressure, 0.3, 1) : clamp(1.05 - speed * 0.5, 0.42, 1);
        g.p = g.p * 0.7 + target * 0.3;
        g.at = ev.timeStamp; g.cx = ev.clientX; g.cy = ev.clientY;
        const [x, y] = toWorld(b.view, ev.clientX - rect.left, ev.clientY - rect.top);
        g.pts.push([x, y, Math.round(g.p * 100) / 100]);
      }
      setDraft({ id: "draft", t: "stroke", pen, color, size, pts: g.pts.slice() });
      return;
    }
    if (g.k === "shape") {
      let w = wx - g.x0, h = wy - g.y0;
      if (e.shiftKey && shape !== "arrow") { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
      const flat = shape !== "arrow";
      setDraft({ id: "draft", t: "shape", kind: shape, color, size: shapeSize, paint, dash, x: flat ? Math.min(g.x0, g.x0 + w) : g.x0, y: flat ? Math.min(g.y0, g.y0 + h) : g.y0, w: flat ? Math.abs(w) : w, h: flat ? Math.abs(h) : h });
      return;
    }
    if (g.k === "link") {
      const end = anchorAt(b.items, wx, wy, b.view.z, g.a.id);
      setSnapId(end.id ?? null);
      setDraft({ id: "draft", t: "link", ...lk, a: g.a, b: end, bend: lk.route === "curve" ? 0.35 : 0 });
      return;
    }
    if (g.k === "linkend") {
      g.moved = true;
      const link = b.items.find(i => i.id === g.id);
      if (!link || link.t !== "link") return;
      const anchor = anchorAt(b.items, wx, wy, b.view.z, (g.which === "a" ? link.b : link.a).id);
      setSnapId(anchor.id ?? null);
      setItems(list => list.map(i => (i.id === g.id && i.t === "link" ? { ...i, [g.which]: anchor } : i)));
      return;
    }
    if (g.k === "bend") {
      g.moved = true;
      const link = b.items.find(i => i.id === g.id);
      if (!link || link.t !== "link") return;
      const geo = linkGeometry(link, b.items);
      const dx = geo.p1[0] - geo.p0[0], dy = geo.p1[1] - geo.p0[1], dist = Math.hypot(dx, dy) || 1;
      if (link.route === "elbow") {
        const f = Math.abs(dx) >= Math.abs(dy) ? (wx - geo.p0[0]) / (dx || 1) : (wy - geo.p0[1]) / (dy || 1);
        const bend = clamp((f - 0.5) / 0.4, -1, 1);
        setItems(list => list.map(i => (i.id === g.id && i.t === "link" ? { ...i, bend } : i)));
      } else {
        // Pulling the middle of a straight arrow bends it into a curve.
        const mx = (geo.p0[0] + geo.p1[0]) / 2, my = (geo.p0[1] + geo.p1[1]) / 2;
        const bend = clamp(((wx - mx) * (-dy / dist) + (wy - my) * (dx / dist)) / (dist * 0.25), -3, 3);
        setItems(list => list.map(i => (i.id === g.id && i.t === "link" ? { ...i, route: "curve", bend } : i)));
      }
      return;
    }
    if (g.k === "erase") { eraseAt(g, wx, wy); return; }
    if (g.k === "drag") {
      const dx = wx - g.last[0], dy = wy - g.last[1];
      if (!g.moved && Math.hypot(sx - g.from[0], sy - g.from[1]) < 3) return;
      g.moved = true; g.last = [wx, wy];
      setItems(items => items.map(i => (selRef.current.includes(i.id) ? moveItem(i, dx, dy) : i)));
      return;
    }
    if (g.k === "resize") {
      g.moved = true;
      setItems(items => items.map(i => {
        if (i.id !== g.id) return i;
        if (i.t === "shape") { const w = i.kind === "arrow" ? wx - i.x : Math.max(8, wx - i.x), h = i.kind === "arrow" ? wy - i.y : Math.max(8, wy - i.y); return { ...i, w, h }; }
        if (i.t === "sticky") return { ...i, w: Math.max(120, wx - i.x), h: Math.max(90, wy - i.y) };
        if (i.t === "text") return { ...i, w: Math.max(60, wx - i.x), fixed: true };
        return i;
      }));
      return;
    }
    if (g.k === "marquee") {
      setMarquee([g.x0, g.y0, sx, sy]);
      const [ax, ay] = toWorld(b.view, Math.min(g.x0, sx), Math.min(g.y0, sy)), [bx, by] = toWorld(b.view, Math.max(g.x0, sx), Math.max(g.y0, sy));
      const box: Box = { x: ax, y: ay, w: bx - ax, h: by - ay };
      const inside = b.items.filter(i => hits(boundsOf(i, b.items), box)).map(i => i.id);
      setSel([...new Set([...g.base, ...inside])]);
    }
  };

  const onUp = (e: RPointerEvent<HTMLDivElement>) => {
    const g = gesture.current; gesture.current = null;
    if (surface.current?.hasPointerCapture(e.pointerId)) surface.current.releasePointerCapture(e.pointerId);
    setPanning(false); setBusy(false);
    if (!g || !boardRef.current) return;
    if (g.k === "pen") {
      const pts = g.pts.length > 2 ? thin(g.pts, 0.5) : g.pts;
      setDraft(null);
      change(items => [...items, { id: uid(), t: "stroke", pen, color, size, pts }]);
    } else if (g.k === "shape") {
      const d = draft; setDraft(null);
      if (d && d.t === "shape" && Math.hypot(d.w, d.h) > 6) { const it = { ...d, id: uid() }; change(items => [...items, it]); setSel([it.id]); setToolState("select"); }
    } else if (g.k === "link") {
      const d = draft; setDraft(null); setSnapId(null);
      if (d && d.t === "link") {
        const geo = linkGeometry(d, boardRef.current.items);
        if (Math.hypot(geo.p1[0] - geo.p0[0], geo.p1[1] - geo.p0[1]) > 10) { const it = { ...d, id: uid() }; change(items => [...items, it]); setSel([it.id]); }
      }
    } else if (g.k === "erase") {
      if (g.changed) remember(g.snap);
    } else if (g.k === "drag" || g.k === "resize" || g.k === "linkend" || g.k === "bend") {
      setSnapId(null);
      if (g.moved) remember(g.snap);
    } else if (g.k === "marquee") {
      setMarquee(null);
    }
  };

  const onDouble = (e: React.MouseEvent<HTMLDivElement>) => {
    const b = boardRef.current; if (!b || tool === "move" || tool === "eraser") return;
    const [wx, wy] = worldOf(e);
    const hit = topItemAt(b.items, wx, wy, 6 / b.view.z);
    if (hit && (hit.t === "text" || hit.t === "sticky")) { setToolState("select"); startEdit(hit); return; }
    if (!hit && tool !== "pen") addAt(wx, wy, "text");
  };

  const startResize = (e: RPointerEvent<SVGElement>, id: string) => {
    e.stopPropagation();
    surface.current!.setPointerCapture(e.pointerId);
    gesture.current = { k: "resize", id, snap: boardRef.current!.items, moved: false };
  };

  /** Takes hold of one end of the picked arrow, or its middle to bend it. */
  const grip = (e: RPointerEvent<SVGElement>, id: string, what: "a" | "b" | "bend") => {
    e.stopPropagation();
    surface.current!.setPointerCapture(e.pointerId);
    const snap = boardRef.current!.items;
    gesture.current = what === "bend" ? { k: "bend", id, snap, moved: false } : { k: "linkend", id, which: what, snap, moved: false };
  };

  // ---- boards ---------------------------------------------------------------------------------
  const switchTo = async (id: string) => { setMenuOpen(false); if (id === boardRef.current?.id) return; await settle(); await open(id); };
  const addBoard = async () => {
    setMenuOpen(false); await settle();
    const b = newBoard(`Board ${metas.length + 1}`);
    await saveBoard(b);
    const list = [...metas, { id: b.id, title: b.title, updated: b.updated }];
    await saveIndex(list);
    await open(b.id);
  };
  const dropBoard = async () => {
    const b = boardRef.current; setMenuOpen(false);
    if (!b || !(await confirmRemoval(`Delete "${b.title}"?`))) return;
    window.clearTimeout(saveTimer.current);
    boardRef.current = null;
    await eraseBoard(b.id);
    const list = metas.filter(m => m.id !== b.id);
    await saveIndex(list);
    setMetas(list);
    if (list.length) await open(list[0].id); else { await open(null); }
  };
  const copyImage = async () => {
    setMenuOpen(false);
    const b = boardRef.current; if (!b) return;
    if (!b.items.length) { say("Nothing to copy yet"); return; }
    try {
      const png = await boardPng(b.items, "#ffffff");
      if (!png) throw new Error("no picture");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
      say("Copied the board as an image");
    } catch { say("Could not copy the image"); }
  };

  const view = board?.view ?? { x: 0, y: 0, z: 1 };
  const items = board?.items ?? [];

  // ---- text formatting ------------------------------------------------------------------------
  const words = items.filter((i): i is Words => sel.includes(i.id) && (i.t === "text" || i.t === "sticky"));
  const showFmt = words.length > 0 && (tool === "select" || !!editing) && !panning && !busy;
  const format = (fn: (i: Words) => Words) => {
    change(list => list.map(i => (sel.includes(i.id) && (i.t === "text" || i.t === "sticky") ? fn(i) : i)));
    // The next text or note starts the way this one was just set.
    const first = words[0];
    if (!first) return;
    const after = fn(first);
    if (after.t === "sticky") setNoteStyle(s => wordStyleOf({ ...after, size: after.size ?? s.size }, s));
    else setTextStyle(s => wordStyleOf(after, s));
    if (after.color !== first.color) setColor(after.color);
  };
  const sizeOf = (i: Words) => (i.t === "text" ? i.size : i.size ?? 16);
  const step = (dir: 1 | -1) => format(i => {
    const cur = sizeOf(i);
    const next = dir > 0 ? TEXT_STEPS.find(s => s > cur) ?? cur : [...TEXT_STEPS].reverse().find(s => s < cur) ?? cur;
    return { ...i, size: next };
  });
  const allBold = words.length > 0 && words.every(i => i.bold), allItalic = words.length > 0 && words.every(i => i.italic);
  const font0: TextFont = words[0]?.font ?? "sans", align0: TextAlign = words[0]?.align ?? "left";
  const AlignIcon = align0 === "center" ? AlignCenter : align0 === "right" ? AlignRight : AlignLeft;
  const fmtBox = (() => {
    if (!showFmt) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity;
    for (const w of words) { const b = boundsOf(w); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); }
    return { left: clamp(((x0 + x1) / 2) * view.z + view.x, 210, Math.max(210, area.w - 210)), top: Math.max(84, y0 * view.z + view.y - 12) };
  })();

  const onlyWords = sel.length > 0 && words.length === sel.length;
  const selShapes = items.filter((i): i is Shape => sel.includes(i.id) && i.t === "shape" && i.kind !== "arrow");
  /** Restyles the picked shapes, and the next shapes drawn start the same way. */
  const restyleShapes = (patch: { paint?: Paint; dash?: Dash }) => {
    if (patch.paint) setPaint(patch.paint);
    if (patch.dash) setDash(patch.dash);
    change(list => list.map(i => (sel.includes(i.id) && i.t === "shape" && i.kind !== "arrow" ? { ...i, ...patch, fill: undefined } : i)));
  };

  // ---- arrows ---------------------------------------------------------------------------------
  const link1 = sel.length === 1 ? items.find((i): i is Link => i.id === sel[0] && i.t === "link") : undefined;
  const geo1 = link1 ? linkGeometry(link1, items) : null;
  const showLink = !!link1 && (tool === "select" || tool === "arrow") && !busy && !panning;
  const patchLink = (patch: Partial<LinkStyle>) => {
    setLk(v => ({ ...v, ...patch }));
    if (link1) change(list => list.map(i => (i.id === link1.id && i.t === "link" ? { ...i, ...patch } : i)));
  };
  const commitLabel = (text: string) => {
    if (!link1 || (link1.label ?? "") === text.trim()) return;
    change(list => list.map(i => (i.id === link1.id && i.t === "link" ? { ...i, label: text.trim() || undefined } : i)));
  };
  const swapEnds = () => { if (link1) change(list => list.map(i => (i.id === link1.id && i.t === "link" ? { ...i, a: i.b, b: i.a } : i))); };
  const halos = items.filter((i): i is Link => i.t === "link" && sel.includes(i.id)).map(l => ({ id: l.id, d: linkGeometry(l, items).path, w: l.size }));
  const portItem = (() => { const id = snapId ?? (tool === "arrow" && !busy ? hoverId : null); return id ? items.find(i => i.id === id) : undefined; })();
  const snapBox = snapId ? (() => { const t = items.find(i => i.id === snapId); return t ? boundsOf(t, items) : null; })() : null;
  const svgItems = useMemo(() => items.map(it => ({ id: it.id, html: svgOf(it, false, dark, items) })).filter(s => s.html), [items, dark]);
  const boxes = useMemo(() => items.filter(i => sel.includes(i.id) && i.t !== "link").map(i => ({ it: i, b: boundsOf(i, items) })), [items, sel]);
  const single = tool === "select" && sel.length === 1 ? items.find(i => i.id === sel[0]) : undefined;

  // A fine rule every step, a stronger one every fifth, and the steps double as you zoom out so the sheet never turns to mush.
  let g = 24 * view.z; while (g < 14) g *= 2; while (g > 56) g /= 2;
  const at = `${view.x}px ${view.y}px`, big = `${g * 5}px ${g * 5}px`, small = `${g}px ${g}px`;
  const grid: CSSProperties =
    paper === "grid" || paper === "blueprint" ? { backgroundSize: `${big}, ${big}, ${small}, ${small}`, backgroundPosition: `${at}, ${at}, ${at}, ${at}` }
    : paper === "dots" ? { backgroundSize: small, backgroundPosition: `${view.x - g / 2}px ${view.y - g / 2}px` }
    : paper === "lines" ? { backgroundSize: `100% ${g * 1.25}px`, backgroundPosition: `0 ${view.y}px` }
    : {};
  const cursor = panning ? "grabbing" : spaceDown || tool === "move" ? "grab" : tool === "select" ? "default" : tool === "text" ? "text" : tool === "shape" || tool === "arrow" ? "crosshair" : "none";
  const ringSize = tool === "eraser" ? 20 : tool === "pen" ? Math.max(6, penWidth(pen, size) * view.z) : 0;
  const empty = !!board && items.length === 0 && !draft && !editing;

  const handle = single && editing !== single.id
    ? (single.t === "text" ? [single.x + single.w, single.y + boundsOf(single).h / 2] : single.t === "stroke" || single.t === "link" ? null : [single.x + single.w, single.y + single.h]) as Pt | null
    : null;

  const menu = menuOpen ? (
    <div className="wb-pop" role="menu" aria-label="Boards">
      <div className="wb-pop-list">
        {[...metas].sort((a, b) => b.updated - a.updated).map(m => (
          <button key={m.id} type="button" role="menuitemradio" aria-checked={m.id === board?.id} className="wb-pop-item" onClick={() => void switchTo(m.id)}>
            <span>{m.id === board?.id ? board.title || "Untitled board" : m.title}</span>{m.id === board?.id ? <Check size={14} /> : null}
          </button>
        ))}
      </div>
      <div className="wb-pop-sep" />
      <div className="wb-papers" role="radiogroup" aria-label="Page">
        {PAPER_LIST.map(p => (
          <button key={p} type="button" role="radio" aria-checked={paper === p} className={`wb-paperpick${paper === p ? " is-on" : ""}`} onClick={() => setPaper(p)} title={PAPER_NAMES[p]}>
            <span className="wb-paperswatch" data-paper={p} aria-hidden="true" /><em>{PAPER_NAMES[p]}</em>
          </button>
        ))}
      </div>
      <div className="wb-pop-sep" />
      <button type="button" role="menuitem" className="wb-pop-item" onClick={() => void addBoard()}><Plus size={15} /><span>New board</span></button>
      <button type="button" role="menuitem" className="wb-pop-item" onClick={() => { setMenuOpen(false); fit(); }}><Maximize2 size={15} /><span>Fit everything</span><kbd>0</kbd></button>
      <button type="button" role="menuitem" className="wb-pop-item" onClick={() => void copyImage()}><Copy size={15} /><span>Copy as image</span></button>
      <div className="wb-pop-sep" />
      <button type="button" role="menuitem" className="wb-pop-item is-danger" onClick={() => void dropBoard()}><Trash2 size={15} /><span>Delete this board</span></button>
    </div>
  ) : null;

  const world = { transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` };
  const wordStyle = (it: Words): CSSProperties => {
    const base: CSSProperties = { left: it.x, top: it.y, fontFamily: FONT_STACKS[it.font ?? "sans"], fontStyle: it.italic ? "italic" : "normal", textAlign: it.align ?? "left" };
    if (it.t === "sticky") return { ...base, width: it.w, minHeight: it.h, background: stickyFill(it.color, dark), color: dark ? "#ececf1" : stickyInk, fontSize: it.size ?? 16, fontWeight: it.bold ? 700 : 400 };
    return { ...base, fontSize: it.size, color: penColor(it.color, dark), fontWeight: it.bold ? 700 : 500, ...(it.fixed ? { width: it.w } : { width: "max-content", maxWidth: 640 }) };
  };

  return (
    <div data-paper={paper} className={`wb${dark ? " is-dark" : ""}${busy ? " is-busy" : ""}${spaceDown || tool === "move" ? " is-moving" : ""}`} ref={root} tabIndex={-1} data-testid="whiteboard" role="application" aria-label="Whiteboard">
      <div className="wb-surface" data-paper={paper} ref={surface} style={{ ...grid, cursor }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onDoubleClick={onDouble} onContextMenu={e => e.preventDefault()} onPointerLeave={() => { if (ring.current) ring.current.style.opacity = "0"; }} onPointerEnter={() => { if (ring.current) ring.current.style.opacity = "1"; }}>
        <svg className="wb-svg" width="100%" height="100%">
          <g transform={`translate(${view.x} ${view.y}) scale(${view.z})`}>
            {svgItems.map(s => <g key={s.id} dangerouslySetInnerHTML={{ __html: s.html }} />)}
            {draft ? <g dangerouslySetInnerHTML={{ __html: svgOf(draft, false, dark, items) }} /> : null}
            {halos.map(h => <path key={h.id} className="wb-linkhalo" d={h.d} fill="none" strokeWidth={h.w + 8} vectorEffect="none" />)}
            {portItem ? portsOf(boundsOf(portItem, items)).map(p => <circle key={p.side} className="wb-port" cx={p.at[0]} cy={p.at[1]} r={4.5 / view.z} vectorEffect="non-scaling-stroke" />) : null}
            {snapBox ? <rect className="wb-snap" x={snapBox.x - 5} y={snapBox.y - 5} width={snapBox.w + 10} height={snapBox.h + 10} rx={8} fill="none" /> : null}
            {tool === "select" ? boxes.map(({ it, b }) => (
              <rect key={it.id} className="wb-sel" x={b.x - 5} y={b.y - 5} width={b.w + 10} height={b.h + 10} rx={6 / view.z} fill="none" vectorEffect="non-scaling-stroke" />
            )) : null}
            {showLink && geo1 && link1 ? <>
              <circle className="wb-handle" cx={geo1.p0[0]} cy={geo1.p0[1]} r={5 / view.z} vectorEffect="non-scaling-stroke" onPointerDown={e => grip(e, link1.id, "a")} />
              <circle className="wb-handle" cx={geo1.p1[0]} cy={geo1.p1[1]} r={5 / view.z} vectorEffect="non-scaling-stroke" onPointerDown={e => grip(e, link1.id, "b")} />
              <circle className="wb-handle wb-bend" cx={geo1.mid[0]} cy={geo1.mid[1]} r={5 / view.z} vectorEffect="non-scaling-stroke" onPointerDown={e => grip(e, link1.id, "bend")} />
            </> : null}
            {handle ? <rect className="wb-handle wb-square" x={handle[0] - 4.5 / view.z} y={handle[1] - 4.5 / view.z} width={9 / view.z} height={9 / view.z} rx={1.5 / view.z} vectorEffect="non-scaling-stroke" onPointerDown={e => startResize(e, single!.id)} /> : null}
          </g>
        </svg>

        <div className="wb-world" style={world}>
          {items.map(it => {
            if (it.t !== "text" && it.t !== "sticky") return null;
            const isEditing = editing === it.id;
            const style = wordStyle(it);
            return isEditing ? (
              <textarea key={it.id} data-id={it.id} className={`wb-item wb-${it.t} is-editing${it.t === "text" && !it.fixed ? " is-auto" : ""}`} style={style} defaultValue={it.text}
                placeholder={it.t === "sticky" ? "Write a note" : "Type"} spellCheck={false}
                onFocus={e => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
                onBlur={e => finishEdit(it.id, e.currentTarget.value)}
                onKeyDown={e => { e.stopPropagation(); if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) e.currentTarget.blur(); }}
                onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}
                onInput={e => { const t = e.currentTarget; t.style.height = "auto"; t.style.height = `${Math.max(t.scrollHeight, it.t === "sticky" ? it.h : 0)}px`; }} />
            ) : (
              <div key={it.id} data-id={it.id} className={`wb-item wb-${it.t}${it.font === "ink" ? " is-ink" : ""}`} style={style}>{it.font === "ink" ? <Inked text={it.text} seed={it.id} /> : it.text}</div>
            );
          })}
        </div>

        <div className="wb-ring" ref={ring} style={{ width: ringSize, height: ringSize, display: ringSize ? "block" : "none", borderColor: tool === "eraser" ? "var(--ink-muted)" : penColor(color, dark) }} />
        {marquee ? <div className="wb-marquee" style={{ left: Math.min(marquee[0], marquee[2]), top: Math.min(marquee[1], marquee[3]), width: Math.abs(marquee[2] - marquee[0]), height: Math.abs(marquee[3] - marquee[1]) }} /> : null}
        {empty ? <div className="wb-hint"><span><kbd>P</kbd>Draw</span><span><kbd>T</kbd>Write</span><span><kbd>A</kbd>Arrow</span><span><kbd>V</kbd>Select</span></div> : null}
      </div>

      <header className="wb-top">
        <button type="button" className="wb-back" onClick={() => void settle().then(onClose)} aria-label="Back to notes" title="Back to notes"><ArrowLeft size={18} strokeWidth={1.6} /></button>
        <input className="wb-title" value={board?.title ?? ""} placeholder="Untitled board" aria-label="Board name" spellCheck={false}
          onChange={e => { const t = e.target.value; setBoard(b => (b ? { ...b, title: t } : b)); }}
          onKeyDown={e => { if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }} />
      </header>

      {fmtBox ? (
        <div className="wb-fmt" style={fmtBox} role="toolbar" aria-label="Text" onPointerDown={e => e.preventDefault()}>
          <div className="wb-fmt-bar">
            {FONTS.map(f => <button key={f.id} type="button" className={`wb-fmt-font${font0 === f.id ? " is-on" : ""}`} style={{ fontFamily: FONT_STACKS[f.id] }} aria-label={f.label} title={f.label} aria-pressed={font0 === f.id} onClick={() => format(i => ({ ...i, font: f.id }))}>Aa</button>)}
            <span className="wb-fmt-rule" />
            <button type="button" onClick={() => step(-1)} aria-label="Smaller text" title="Smaller"><Minus size={14} /></button>
            <span className="wb-fmt-size">{Math.round(sizeOf(words[0]))}</span>
            <button type="button" onClick={() => step(1)} aria-label="Bigger text" title="Bigger"><Plus size={14} /></button>
            <span className="wb-fmt-rule" />
            <button type="button" className={allBold ? "is-on" : ""} aria-pressed={allBold} onClick={() => format(i => ({ ...i, bold: !allBold }))} aria-label="Bold" title="Bold"><Bold size={15} /></button>
            <button type="button" className={allItalic ? "is-on" : ""} aria-pressed={allItalic} onClick={() => format(i => ({ ...i, italic: !allItalic }))} aria-label="Italic" title="Italic"><Italic size={15} /></button>
            <button type="button" onClick={() => format(i => ({ ...i, align: ALIGNS[(ALIGNS.indexOf(align0) + 1) % 3] }))} aria-label="Alignment" title="Alignment"><AlignIcon size={15} /></button>
            <span className="wb-fmt-rule" />
            <button type="button" className="wb-fmt-color" aria-label="Colour" title="Colour" aria-expanded={fmtColors} onClick={() => setFmtColors(v => !v)}><i style={{ background: words.every(w => w.color === words[0].color) ? penColor(words[0].color, dark) : "conic-gradient(#e5484d,#f08c00,#2f9e63,#3b82f6,#8b5cf6,#e5484d)" }} /></button>
          </div>
          {fmtColors ? <div className="wb-fmt-pop"><Swatches color={words[0].color} onColor={c => format(i => ({ ...i, color: c }))} /></div> : null}
        </div>
      ) : null}

      {showLink && geo1 && link1 ? (
        <div className="wb-linkcard" role="group" aria-label="Arrow" onPointerDown={e => { if (!(e.target as HTMLElement).closest("input")) e.preventDefault(); }}>
          <LinkControls value={{ route: link1.route, head: link1.head, tail: link1.tail, dash: link1.dash, size: link1.size, color: link1.color }} onChange={patchLink} />
          <div className="wb-lc-foot">
            <input key={link1.id} className="wb-linklabel" defaultValue={link1.label ?? ""} placeholder="Label" aria-label="Label" spellCheck={false}
              onBlur={e => commitLabel(e.currentTarget.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }} />
            <button type="button" onClick={swapEnds} aria-label="Swap the ends" title="Swap the ends"><ArrowLeftRight size={15} strokeWidth={1.6} /></button>
            <button type="button" onClick={removeSelected} aria-label="Delete" title="Delete"><Trash2 size={15} strokeWidth={1.6} /></button>
          </div>
        </div>
      ) : null}

      {tool === "select" && sel.length && !onlyWords && !link1 ? (
        <div className="wb-selbar" role="toolbar" aria-label="Selection">
          {selShapes.length ? <>
            <ShapeControls paint={paintOf(selShapes[0])} onPaint={p => restyleShapes({ paint: p })} dash={selShapes[0].dash ?? "solid"} onDash={d => restyleShapes({ dash: d })} />
            <span className="wb-fmt-rule" />
          </> : null}
          <Swatches color={color} onColor={recolor} />
          <span className="wb-fmt-rule" />
          <button type="button" onClick={duplicate} aria-label="Duplicate" title="Duplicate (Ctrl D)"><Copy size={15} /></button>
          <button type="button" onClick={removeSelected} aria-label="Delete" title="Delete"><Trash2 size={15} /></button>
        </div>
      ) : null}
      {tool === "select" && onlyWords && !editing ? (
        <div className="wb-selbar wb-selbar-min" role="toolbar" aria-label="Selection">
          <button type="button" onClick={duplicate} aria-label="Duplicate" title="Duplicate (Ctrl D)"><Copy size={15} /></button>
          <button type="button" onClick={removeSelected} aria-label="Delete" title="Delete"><Trash2 size={15} /></button>
        </div>
      ) : null}

      <div className="wb-ghosts wb-hist" role="group" aria-label="History">
        <button type="button" onClick={undo} disabled={!past.current.length} aria-label="Undo" title="Undo (Ctrl Z)"><Undo2 size={17} strokeWidth={1.6} /></button>
        <button type="button" onClick={redo} disabled={!future.current.length} aria-label="Redo" title="Redo (Ctrl Shift Z)"><Redo2 size={17} strokeWidth={1.6} /></button>
      </div>
      <span className="wb-coords" ref={coords} aria-hidden="true">0, 0</span>
      {items.length > 0 && area.w > 0 ? <Minimap items={items} view={view} area={area} onJump={(wx, wy) => setView(v => ({ ...v, x: area.w / 2 - wx * v.z, y: area.h / 2 - wy * v.z }))} /> : null}
      <div className="wb-ghosts wb-zoom" role="group" aria-label="Zoom">
        <button type="button" onClick={() => centreZoom(0.8)} disabled={view.z <= MIN_Z} aria-label="Zoom out"><Minus size={16} strokeWidth={1.6} /></button>
        <button type="button" className="wb-pct" onClick={() => setView(v => zoomAt(v, area.w / 2, area.h / 2, 1 / v.z))} title="Reset to 100%">{Math.round(view.z * 100)}%</button>
        <button type="button" onClick={() => centreZoom(1.25)} disabled={view.z >= MAX_Z} aria-label="Zoom in"><Plus size={16} strokeWidth={1.6} /></button>
        <button type="button" onClick={fit} aria-label="Fit everything" title="Fit everything (0)"><Maximize2 size={15} strokeWidth={1.6} /></button>
      </div>

      <Toolbar tool={tool} onTool={setTool} pen={pen} onPen={setPen} shape={shape} onShape={setShape} paint={paint} onPaint={setPaint} dash={dash} onDash={setDash} textKind={textKind} onTextKind={setTextKind}
        color={color} onColor={recolor} size={size} onSize={setSize} cardOpen={cardOpen} onCard={setCardOpen} collapsed={collapsed} onCollapsed={setCollapsed}
        menuOpen={menuOpen} onMenu={() => setMenuOpen(o => !o)} menu={menu} lk={lk} onLk={patchLink} linkSelected={showLink} />

      {toast ? <div className="wb-toast" role="status">{toast}</div> : null}
    </div>
  );
}
