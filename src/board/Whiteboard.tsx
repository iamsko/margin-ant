// The whiteboard: an endless, quiet page for drawing, shapes, text and notes.
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import type { PointerEvent as RPointerEvent } from "react";
import { ArrowLeft, Check, ChevronRight, Copy, Maximize2, Minus, PanelBottomClose, Plus, Redo2, Trash2, Undo2 } from "lucide-react";
import { useWindowCloseSave } from "../lib/windowCloseSave";
import { usePaneKeys } from "../windows/paneScope";
import { confirmRemoval } from "../components/HoldDelete";
import {
  DEFAULT_LINK, MAX_Z, MIN_Z, attachAt, boundsOf, clamp, eraseAlong, inkScale, portAt, portsOf, fitView, freeEnds, hits, linkGeometry, moveItem, newBoard, nextBoardTitle, penWidth, removeItems, stepSize, thin, tidyInk, toWorld, topItemAt, uid, zoomAt,
  type Anchor, type Board, type Dash, type Shape, type Link, type BoardMeta, type Box, type Item, type Pen, type Pt, type ShapeKind,
} from "./model";
import { eraseBoard, loadBoard, loadIndex, saveBoard } from "./storage";
import type { BoardAsk } from "./BoardHost";
import { boardPng, penColor } from "./svg";
import { Toolbar, type Tool } from "./Toolbar";
import { SelectionBar } from "./SelectionBar";
import { WordsItem, isWords, type Words } from "./Words";
import type { LinkStyle } from "./LinkControls";
import { PAPER_COLOR, PAPER_LIST, PAPER_NAMES, darkPaper, parseKept, wordStyleOf, type Kept, type Paint, type Paper, type WordStyle } from "./style";
import { useBoardPaint, type Lift, type Scene } from "./useBoardPaint";
import { useBoardView, type View } from "./useBoardView";
import { wheelReader } from "./wheel";
import "./board.css";

const LAST = "marginant.board.last";
const KEPT = "marginant.board.style";
const readKept = (): Kept => { try { return parseKept(localStorage.getItem(KEPT)); } catch { return parseKept(null); } };
const STICKY_W = 200, STICKY_H = 84;
type Gesture =
  | { k: "pan"; sx: number; sy: number; vx: number; vy: number }
  | { k: "pinch"; d: number; mx: number; my: number; from: View }
  | { k: "pen"; pts: Pt[]; at: number; p: number; cx: number; cy: number }
  | { k: "shape"; x0: number; y0: number }
  | { k: "erase"; snap: Item[]; at: Pt }
  | { k: "drag"; last: Pt; snap: Item[]; moved: boolean; from: Pt; /** a press without a drag on words already picked opens them for writing */ write?: string }
  | { k: "marquee"; x0: number; y0: number; base: string[] }
  | { k: "resize"; id: string; snap: Item[]; moved: boolean }
  | { k: "link"; a: Anchor }
  | { k: "linkend"; id: string; which: "a" | "b"; snap: Item[]; moved: boolean }
  | { k: "bend"; id: string; snap: Item[]; moved: boolean };
type Spot = { clientX: number; clientY: number; shiftKey: boolean };

/** A round pointer the size of the line. The system draws it, so it never trails behind the hand. */
function dotCursor(px: number, color: string, solid: boolean): string {
  const d = clamp(Math.round(px), 5, 60), s = d + 4, c = s / 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}"><circle cx="${c}" cy="${c}" r="${d / 2}" fill="${solid ? color : "none"}" stroke="${solid ? "#fff" : color}" stroke-width="1.2"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${Math.round(c)} ${Math.round(c)}, crosshair`;
}

export function Whiteboard({ ask, onClose }: { ask: BoardAsk; onClose: () => void }) {
  const ownsKeys = usePaneKeys();
  const [metas, setMetas] = useState<BoardMeta[]>([]);
  const [board, setBoard] = useState<Board | null>(null);
  const boardRef = useRef<Board | null>(null);
  boardRef.current = board;
  // A new board nobody has touched yet. It is not saved, so looking at an empty page leaves nothing behind.
  const untouched = useRef<Board | null>(null);

  // The tools come back the way they were left: colour, pen, shape and how text was last set.
  const [kept0] = useState(readKept);
  const [tool, setToolState] = useState<Tool>("pen");
  const [pen, setPen] = useState<Pen>(kept0.pen);
  const [shape, setShape] = useState<ShapeKind>(kept0.shape);
  const [paint, setPaint] = useState<Paint>(kept0.paint);
  const [dash, setDash] = useState<Dash>(kept0.dash);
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
  const [pagesOpen, setPagesOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => { try { return !ask.list && localStorage.getItem("marginant.board.tools") === "0"; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem("marginant.board.tools", collapsed ? "0" : "1"); } catch { /* not remembered */ } }, [collapsed]);
  const [menuOpen, setMenuOpen] = useState(!!ask.list);
  const [sel, setSel] = useState<string[]>([]);
  const selRef = useRef<string[]>([]);
  selRef.current = sel;
  const [editing, setEditing] = useState<string | null>(null);
  const [toast, setToast] = useState("");
  const [area, setArea] = useState({ w: 0, h: 0 });
  const [themeDark, setDark] = useState(false);
  const paper: Paper = board?.paper ?? "grid";
  // A coloured page decides for itself whether ink goes light; the others follow the theme.
  const dark = PAPER_COLOR[paper] ? darkPaper(paper) : themeDark;
  const setPaper = (next: Paper) => setBoard(b => (b ? { ...b, paper: next } : b));
  const [lk, setLk] = useState<LinkStyle>(DEFAULT_LINK);
  const [snapId, setSnapId] = useState<string | null>(null);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [, bump] = useReducer((n: number) => n + 1, 0);

  const root = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const paperEl = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const overlay = useRef<SVGGElement>(null);
  const marquee = useRef<HTMLDivElement>(null);
  const pct = useRef<HTMLButtonElement>(null);
  // The line, shape or arrow being drawn right now. It is painted straight away, without React.
  const draft = useRef<Item | null>(null);
  // What is being dragged moves on the page itself; the board takes in the move once, when it is let go.
  const lift = useRef<Lift | null>(null);
  const pickedEl = useRef<SVGGElement>(null);
  const moving = useRef(false);
  const space = useRef(false);
  const fingers = useRef(new Map<number, Pt>());
  const penSeen = useRef(false);
  const gesture = useRef<Gesture | null>(null);
  const past = useRef<Item[][]>([]);
  const future = useRef<Item[][]>([]);
  const spot = useRef<Spot | null>(null);
  const spotFrame = useRef(0);
  const editPrev = useRef<{ items: Item[]; isNew: boolean } | null>(null);
  const saveTimer = useRef<number>(0);
  const centred = useRef(false);

  const size = tool === "shape" ? shapeSize : sizes[pen];
  // What React draws is told apart from what changes many times a second, which is marked on the page directly.
  const mark = (name: "busy" | "panning" | "space" | "moving", on: boolean) => { const el = root.current; if (el) { if (on) el.dataset[name] = ""; else delete el.dataset[name]; } };

  // ---- the view, and painting -------------------------------------------------------------------
  const canvas = useBoardPaint();
  const pageColor = useRef("#ffffff");
  const step = useRef(0);
  const scene = (b: Board): Scene => ({ items: b.items, view: view.now.current, area, dark, paper: pageColor.current, moving: moving.current });
  const paintAll = () => {
    const b = boardRef.current, v = view.now.current;
    if (!b) return;
    const by = `translate(${v.x}px, ${v.y}px) scale(${v.z})`;
    if (world.current) world.current.style.transform = by;
    overlay.current?.setAttribute("transform", `translate(${v.x} ${v.y}) scale(${v.z})`);
    if (pct.current) pct.current.textContent = `${Math.round(v.z * 100)}%`;
    const page = paperEl.current;
    if (page) {
      // The rules double as you zoom out, so the page never turns to mush. The page itself only slides by less than one step.
      let g = 24 * v.z; while (g < 14) g *= 2; while (g > 56) g /= 2;
      const tall = paper === "lines" ? g * 1.25 : g, reach = paper === "blueprint" ? g * 5 : g, down = paper === "blueprint" ? g * 5 : tall;
      if (step.current !== g) { step.current = g; page.style.setProperty("--g", `${g}px`); page.style.setProperty("--g5", `${g * 5}px`); page.style.setProperty("--gt", `${tall}px`); }
      page.style.transform = `translate(${((v.x % reach) + reach) % reach}px, ${((v.y % down) + down) % down}px)`;
    }
    const s = scene(b);
    canvas.paint(s, lift.current);
    canvas.paintLive(draft.current, lift.current, s);
  };
  const view = useBoardView(paintAll, on => { moving.current = on; mark("moving", on); });
  const paintDraft = () => { const b = boardRef.current; if (b) canvas.paintLive(draft.current, lift.current, scene(b)); };
  /** Shows how far the lifted things have come, or sets them down where React has them. */
  const slide = (l: Lift | null) => {
    const by = l ? `${l.dx}px ${l.dy}px` : "", ids = (l ?? lift.current)?.ids;
    if (ids) for (const el of world.current?.querySelectorAll<HTMLElement>("[data-id]") ?? []) if (ids.has(el.dataset.id!)) el.style.translate = by;
    if (l) pickedEl.current?.setAttribute("transform", `translate(${l.dx} ${l.dy})`); else pickedEl.current?.removeAttribute("transform");
    lift.current = l;
  };

  const setSize = (n: number) => (tool === "shape" ? setShapeSize(n) : setSizes(s => ({ ...s, [pen]: n })));

  const say = useCallback((text: string) => { setToast(text); window.setTimeout(() => setToast(t => (t === text ? "" : t)), 2200); }, []);

  // ---- saving ---------------------------------------------------------------------------------
  const flush = useCallback(async (): Promise<boolean> => {
    window.clearTimeout(saveTimer.current);
    const b = boardRef.current;
    if (!b) return true;
    const u = untouched.current;
    // A line still being drawn is left alone; the board is saved a moment after it is done.
    if (gesture.current && surface.current) { saveTimer.current = window.setTimeout(() => void flush(), 700); return true; }
    if (u && u.id === b.id && !b.items.length && b.title === u.title && b.paper === u.paper) return true;
    untouched.current = null;
    try {
      setMetas(await saveBoard({ ...b, view: view.now.current }));
      return true;
    } catch { return false; }
  }, [view.now]);

  const settle = useCallback(async () => {
    // A note still being typed is saved by leaving the field first.
    (document.activeElement as HTMLElement | null)?.blur?.();
    await new Promise(r => window.setTimeout(r, 30));
    return flush();
  }, [flush]);

  useWindowCloseSave(settle);
  useEffect(() => () => { gesture.current = null; window.clearTimeout(saveTimer.current); cancelAnimationFrame(spotFrame.current); void flush(); }, [flush]);
  useEffect(() => {
    if (!board) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void flush(), 700);
  }, [board, view.rest, flush]);
  const started0 = board && (untouched.current?.id !== board.id || board.items.length > 0) ? board.id : null;
  useEffect(() => { if (started0) try { localStorage.setItem(LAST, started0); } catch { /* not remembered */ } }, [started0]);

  // ---- opening --------------------------------------------------------------------------------
  const show = useCallback((b: Board, list: BoardMeta[]) => {
    past.current = []; future.current = [];
    gesture.current = null; draft.current = null; lift.current = null; boardRef.current = b;
    view.set(b.view);
    centred.current = b.view.x !== 0 || b.view.y !== 0;
    setSel([]); setEditing(null); setMetas(list); setBoard(b); bump();
  }, [view.set]);
  const open = useCallback(async (id: string | null) => {
    let list = await loadIndex();
    const last = id ?? (() => { try { return localStorage.getItem(LAST); } catch { return null; } })();
    const target = list.find(m => m.id === last) ?? [...list].sort((a, b) => b.updated - a.updated)[0];
    let b = target ? await loadBoard(target.id) : null;
    if (!b) {
      b = target ? { ...newBoard(target.title), id: target.id } : newBoard();
      list = await saveBoard(b);
    }
    show(b, list);
  }, [show]);
  const openNew = useCallback(async () => {
    const list = await loadIndex();
    const b = newBoard(nextBoardTitle(list));
    untouched.current = b;
    show(b, list);
  }, [show]);
  const started = useRef(false);
  useEffect(() => { if (started.current) return; started.current = true; void (ask.fresh ? openNew() : open(ask.id ?? null)); }, [open, openNew, ask]);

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
    view.set(board.items.length ? fitView(board.items, area.w, Math.max(200, area.h - 110)) : { x: area.w / 2, y: area.h / 2, z: 1 });
  }, [board, area]);

  // ---- editing the items ----------------------------------------------------------------------
  // The newest items are kept at hand straight away, so several changes inside one frame never lose each other.
  const setItems = useCallback((fn: (items: Item[]) => Item[]) => {
    const b = boardRef.current;
    if (!b) return;
    const items = fn(b.items);
    if (items === b.items) return;
    boardRef.current = { ...b, items };
    setBoard(boardRef.current);
  }, []);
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

  const setTool = (t: Tool) => { setToolState(t); if (t !== "select") setSel([]); setMenuOpen(false); setCardOpen(false); };

  /** The colour in hand. Whatever is picked takes it too. */
  const recolor = (c: string) => {
    setColor(c); setLk(v => ({ ...v, color: c }));
    if (sel.length) change(items => items.map(i => (sel.includes(i.id) ? { ...i, color: c } : i)));
  };
  const removeSelected = () => { if (!sel.length) return; change(items => removeItems(items, new Set(sel))); setSel([]); };
  const duplicate = () => {
    const b = boardRef.current; if (!b || !sel.length) return;
    const copies = b.items.filter(i => sel.includes(i.id)).map(i => ({ ...moveItem(i, 28, 28), id: uid() }) as Item);
    change(items => [...items, ...copies]); setSel(copies.map(c => c.id));
  };

  const finishEdit = (id: string, text: string) => {
    const prev = editPrev.current; editPrev.current = null;
    const b = boardRef.current; if (!b || !prev) return;
    setEditing(null);
    const was = prev.items.find(i => i.id === id);
    if (!text.trim()) {
      setItems(items => items.filter(i => i.id !== id)); setSel(s => s.filter(i => i !== id));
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

  const addAt = (x: number, y: number, kind: "text" | "note") => {
    const b = boardRef.current; if (!b) return;
    commitEditing();
    const k = inkScale(view.now.current.z);
    const it: Item = kind === "note"
      ? { id: uid(), t: "sticky", color, x: x - (STICKY_W * k) / 2, y: y - 24 * k, w: STICKY_W * k, h: STICKY_H * k, text: "", ...noteStyle, size: noteStyle.size * k, k }
      : { id: uid(), t: "text", color, x, y: y - textStyle.size * k * 0.7, w: 60 * k, text: "", ...textStyle, size: textStyle.size * k, k };
    const prev = boardRef.current!.items;
    setItems(items => [...items, it]);
    // Once words are placed the pointer is back in hand, so the next click finishes them instead of starting more.
    setTool("select");
    startEdit(it, true, prev);
  };

  // ---- view -----------------------------------------------------------------------------------
  const centreZoom = (factor: number) => view.zoom(area.w / 2, area.h / 2, factor);
  // The dock sits along the bottom, so the picture is fitted into the space above it.
  const fit = () => { const b = boardRef.current; if (b) view.glide(fitView(b.items, area.w, Math.max(200, area.h - 110)), area.w, area.h); };

  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    const read = wheelReader();
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const g = gesture.current;
      if (g && g.k !== "drag" && g.k !== "link" && g.k !== "shape") return;
      const m = read(e), v = view.now.current;
      if (m.k === "pan") { view.set({ ...v, x: v.x - m.dx, y: v.y - m.dy }); return; }
      const r = el.getBoundingClientRect(), sx = e.clientX - r.left, sy = e.clientY - r.top;
      if (m.smooth) view.zoom(sx, sy, m.factor); else view.set(zoomAt(v, sx, sy, m.factor));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [view.set, view.zoom, view.now, board === null]);

  // ---- keyboard -------------------------------------------------------------------------------
  useEffect(() => {
    const typing = (e: Event) => !!(e.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable='true']");
    const down = (e: KeyboardEvent) => {
      if (!ownsKeys(e) || typing(e)) return;
      const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
      if (k === " ") { e.preventDefault(); space.current = true; mark("space", true); return; }
      if (mod && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
      if (mod && k === "y") { e.preventDefault(); redo(); return; }
      if (mod && k === "a") { e.preventDefault(); setToolState("select"); setSel((boardRef.current?.items ?? []).map(i => i.id)); return; }
      if (mod && k === "d") { e.preventDefault(); duplicate(); return; }
      if (mod) return;
      if (k === "escape") { if (menuOpen) setMenuOpen(false); else if (cardOpen) setCardOpen(false); else if (sel.length) setSel([]); else setTool("select"); return; }
      if (k === "delete" || k === "backspace") { e.preventDefault(); removeSelected(); return; }
      if (k.startsWith("arrow") && selRef.current.length) {
        e.preventDefault();
        const step = e.shiftKey ? 20 : 4, dx = k === "arrowleft" ? -step : k === "arrowright" ? step : 0, dy = k === "arrowup" ? -step : k === "arrowdown" ? step : 0;
        change(items => items.map(i => (selRef.current.includes(i.id) ? moveItem(i, dx, dy) : i)));
        return;
      }
      const map: Record<string, Tool> = { v: "select", h: "move", e: "eraser", p: "pen", s: "shape", t: "text", n: "note", a: "arrow" };
      if (map[k]) { e.preventDefault(); setTool(map[k]); return; }
      if (k === "0") fit();
      if (k === "=" || k === "+") centreZoom(1.25);
      if (k === "-") centreZoom(0.8);
    };
    const up = (e: KeyboardEvent) => { if (e.key === " ") { space.current = false; mark("space", false); } };
    const left = () => { space.current = false; mark("space", false); };
    window.addEventListener("keydown", down); window.addEventListener("keyup", up); window.addEventListener("blur", left);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); window.removeEventListener("blur", left); };
  });

  useEffect(() => {
    if (!menuOpen) return;
    const away = (e: MouseEvent) => { if (!(e.target as Element).closest(".wb-pop, [aria-label='Boards and more']")) setMenuOpen(false); };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [menuOpen]);

  useEffect(() => { root.current?.focus({ preventScroll: true }); }, [board === null]);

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
  // Words report their real size as they are drawn; the sizes are taken in together, for picking, arrows and export.
  const measured = useRef(new Map<string, [number, number]>());
  const onSize = useCallback((id: string, w: number, h: number) => { measured.current.set(id, [w, h]); }, []);
  const doneRef = useRef(finishEdit);
  doneRef.current = finishEdit;
  const onDone = useCallback((id: string, text: string) => doneRef.current(id, text), []);
  useLayoutEffect(() => {
    if (!measured.current.size) return;
    const got = measured.current; measured.current = new Map();
    setItems(items => {
      let any = false;
      const next = items.map(i => {
        const m = got.get(i.id);
        if (!m || !isWords(i)) return i;
        const w = i.t === "text" && !i.fixed && Math.abs(m[0] - i.w) > 1.5 ? m[0] : i.w;
        const h = i.t === "text" ? (Math.abs(m[1] - (i.h ?? 0)) > 1.5 ? m[1] : i.h) : m[1] > i.h + 1.5 ? m[1] : i.h;
        if (w === i.w && h === i.h) return i;
        any = true;
        return { ...i, w, h } as Item;
      });
      return any ? next : items;
    });
  });

  // Everything painted outside React is put right after each change, before it shows.
  useLayoutEffect(() => {
    if (surface.current) pageColor.current = PAPER_COLOR[paper] ?? (getComputedStyle(surface.current).getPropertyValue("--bg-canvas").trim() || "#ffffff");
    step.current = 0;
  }, [paper, dark, board === null]);
  useLayoutEffect(paintAll, [board?.items, area, dark, paper, sel, tool, editing]);

  // ---- pointer --------------------------------------------------------------------------------
  const local = (e: { clientX: number; clientY: number }): Pt => { const r = surface.current!.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const worldOf = (e: { clientX: number; clientY: number }): Pt => { const [sx, sy] = local(e); return toWorld(view.now.current, sx, sy); };

  /** Where an arrow end lands: on a port if one is close, on the item if it is over one, otherwise free. */
  const anchorAt = (list: Item[], wx: number, wy: number, z: number, not?: string): Anchor => {
    const p = portAt(list, wx, wy, 16 / z, not);
    if (p) return { x: wx, y: wy, id: p.item.id, side: p.side };
    const t = attachAt(list, wx, wy, 8 / z, not);
    return t ? { x: wx, y: wy, id: t.id } : { x: wx, y: wy };
  };

  const dropDraft = () => { draft.current = null; paintDraft(); };
  /** Ends whatever is under way without keeping a half-made line, for when a second finger lands. */
  const abandon = () => {
    const g = gesture.current; gesture.current = null;
    slide(null); dropDraft(); setSnapId(null);
    if (marquee.current) marquee.current.hidden = true;
    if (g && "snap" in g) setItems(() => g.snap);
  };
  const pinchNow = () => { const [a, b] = [...fingers.current.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 }; };

  const onDown = (e: RPointerEvent<HTMLDivElement>) => {
    const b = boardRef.current;
    if (!b) return;
    const [sx, sy] = local(e);
    if (e.pointerType === "pen") penSeen.current = true;
    if (e.pointerType === "touch") {
      fingers.current.set(e.pointerId, [sx, sy]);
      if (fingers.current.size === 2) { abandon(); gesture.current = { k: "pinch", ...pinchNow(), from: view.now.current }; return; }
    }
    if (gesture.current) return;
    // A click beside the open menu only shuts it.
    if (menuOpen) { setMenuOpen(false); return; }
    if (cardOpen) setCardOpen(false);
    const wasEditing = !!editing;
    commitEditing();
    if (document.activeElement !== root.current) root.current?.focus({ preventScroll: true });
    surface.current!.setPointerCapture(e.pointerId);
    view.stop();
    const v = view.now.current, [wx, wy] = toWorld(v, sx, sy);
    // The middle or right button, the space bar, or a finger next to a real pen, moves the page with any tool.
    if (e.button === 1 || e.button === 2 || space.current || tool === "move" || (e.pointerType === "touch" && penSeen.current)) {
      gesture.current = { k: "pan", sx, sy, vx: v.x, vy: v.y }; mark("panning", true); return;
    }
    if (tool === "pen") {
      mark("busy", true);
      const real = e.pointerType === "pen" && e.pressure > 0;
      const p = real ? clamp(0.3 + 0.7 * e.pressure, 0.3, 1) : 0.7;
      gesture.current = { k: "pen", pts: [[wx, wy, p]], at: e.timeStamp, p, cx: e.clientX, cy: e.clientY };
      draft.current = { id: "draft", t: "stroke", pen, color, size, k: inkScale(v.z), pts: [[wx, wy, p]] };
      paintDraft();
    } else if (tool === "shape") {
      mark("busy", true);
      gesture.current = { k: "shape", x0: wx, y0: wy };
    } else if (tool === "arrow") {
      mark("busy", true); setSel([]);
      const a = anchorAt(b.items, wx, wy, v.z);
      gesture.current = { k: "link", a };
      draft.current = { id: "draft", t: "link", ...lk, size: lk.size * inkScale(v.z), a, b: { x: wx, y: wy }, bend: lk.route === "curve" ? 0.35 : 0 };
    } else if (tool === "text" || tool === "note") {
      // A click on words that are there opens them; anywhere else starts new ones.
      const hit = topItemAt(boardRef.current!.items, wx, wy, 4 / v.z);
      if (hit && isWords(hit)) { setTool("select"); startEdit(hit); } else addAt(wx, wy, tool);
    } else if (tool === "eraser") {
      mark("busy", true);
      gesture.current = { k: "erase", snap: b.items, at: [wx, wy] };
      setItems(items => eraseAlong(items, [wx, wy], [wx, wy], 10 / v.z));
    } else {
      const items = boardRef.current!.items, hit = topItemAt(items, wx, wy, 6 / v.z);
      if (hit) {
        const again = !wasEditing && !e.shiftKey && sel.length === 1 && sel[0] === hit.id && isWords(hit);
        const ids = e.shiftKey ? (sel.includes(hit.id) ? sel.filter(i => i !== hit.id) : [...sel, hit.id]) : sel.includes(hit.id) ? sel : [hit.id];
        setSel(ids); selRef.current = ids;
        gesture.current = { k: "drag", last: [wx, wy], snap: items, moved: false, from: [sx, sy], write: again ? hit.id : undefined };
      } else {
        if (!e.shiftKey) setSel([]);
        gesture.current = { k: "marquee", x0: sx, y0: sy, base: e.shiftKey ? sel : [] };
      }
    }
  };

  const onMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch" && fingers.current.has(e.pointerId)) fingers.current.set(e.pointerId, local(e));
    const g = gesture.current;
    if (g?.k === "pen") {
      // Every place the pen reported is kept, not only one a frame, so quick writing stays round.
      const evs = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [], rect = surface.current!.getBoundingClientRect(), v = view.now.current;
      for (const ev of evs.length ? evs : [e.nativeEvent]) {
        const far = Math.hypot(ev.clientX - g.cx, ev.clientY - g.cy);
        if (far < 0.8) continue;
        const speed = far / Math.max(1, ev.timeStamp - g.at);
        // A real pen reports its pressure. A mouse draws thinner the faster it moves, as ink does.
        const target = ev.pointerType === "pen" && ev.pressure > 0 ? clamp(0.3 + 0.7 * ev.pressure, 0.3, 1) : clamp(1.02 - speed * 0.28, 0.55, 1);
        g.p = g.p * 0.78 + target * 0.22;
        g.at = ev.timeStamp; g.cx = ev.clientX; g.cy = ev.clientY;
        const [x, y] = toWorld(v, ev.clientX - rect.left, ev.clientY - rect.top);
        g.pts.push([x, y, Math.round(g.p * 100) / 100]);
      }
    }
    if (!g && tool !== "arrow") return;
    // The rest happens once a frame, however often the mouse reports.
    spot.current = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
    if (!spotFrame.current) spotFrame.current = requestAnimationFrame(() => { spotFrame.current = 0; moveRef.current(); });
  };

  const follow = () => {
    const e = spot.current, b = boardRef.current; spot.current = null;
    if (!e || !b || !surface.current) return;
    const g = gesture.current, v = view.now.current, [sx, sy] = local(e), [wx, wy] = toWorld(v, sx, sy);
    if (!g) {
      // With the arrow tool in hand, the item under the pointer shows its ports.
      if (tool === "arrow") { const id = attachAt(b.items, wx, wy, 10 / v.z)?.id ?? null; setHoverId(h => (h === id ? h : id)); }
      return;
    }
    if (g.k === "pinch") {
      if (fingers.current.size < 2) return;
      const now = pinchNow(), next = zoomAt(g.from, g.mx, g.my, now.d / g.d);
      view.set({ ...next, x: next.x + now.mx - g.mx, y: next.y + now.my - g.my });
      return;
    }
    if (g.k === "pan") { view.set({ z: v.z, x: g.vx + (sx - g.sx), y: g.vy + (sy - g.sy) }); return; }
    if (g.k === "pen") {
      if (draft.current?.t === "stroke") draft.current = { ...draft.current, pts: g.pts.slice() };
      paintDraft();
      return;
    }
    if (g.k === "shape") {
      let w = wx - g.x0, h = wy - g.y0;
      if (e.shiftKey) { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
      draft.current = { id: "draft", t: "shape", kind: shape, color, size: shapeSize, k: inkScale(v.z), paint, dash, x: Math.min(g.x0, g.x0 + w), y: Math.min(g.y0, g.y0 + h), w: Math.abs(w), h: Math.abs(h) };
      paintDraft();
      return;
    }
    if (g.k === "link") {
      const end = anchorAt(b.items, wx, wy, v.z, g.a.id);
      setSnapId(end.id ?? null);
      if (draft.current?.t === "link") draft.current = { ...draft.current, b: end };
      paintDraft();
      return;
    }
    if (g.k === "linkend") {
      g.moved = true;
      const link = b.items.find(i => i.id === g.id);
      if (!link || link.t !== "link") return;
      const anchor = anchorAt(b.items, wx, wy, v.z, (g.which === "a" ? link.b : link.a).id);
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
    if (g.k === "erase") { const from = g.at; g.at = [wx, wy]; setItems(items => eraseAlong(items, from, [wx, wy], 10 / v.z)); return; }
    if (g.k === "drag") {
      const chosen = new Set(selRef.current);
      if (!g.moved) {
        if (Math.hypot(sx - g.from[0], sy - g.from[1]) < 4) return;
        g.moved = true; mark("busy", true);
        // Arrows that are dragged along with other things come loose from anything that stays behind.
        setItems(list => (list.some(i => i.t === "link" && chosen.has(i.id)) ? list.map(i => (i.t === "link" && chosen.has(i.id) ? freeEnds(i, list, chosen) : i)) : list));
      }
      slide({ ids: lift.current?.ids ?? chosen, dx: wx - g.last[0], dy: wy - g.last[1] });
      const now = boardRef.current;
      if (now) { const s = scene(now); canvas.paint(s, lift.current); canvas.paintLive(null, lift.current, s); }
      return;
    }
    if (g.k === "resize") {
      g.moved = true;
      setItems(items => items.map(i => {
        if (i.id !== g.id) return i;
        const k = ("k" in i && i.k) || 1;
        if (i.t === "shape") { const w = i.kind === "arrow" ? wx - i.x : Math.max(8 * k, wx - i.x), h = i.kind === "arrow" ? wy - i.y : Math.max(8 * k, wy - i.y); return { ...i, w, h }; }
        if (i.t === "sticky") return { ...i, w: Math.max(80 * k, wx - i.x), h: Math.max(44 * k, wy - i.y) };
        if (i.t === "text") return { ...i, w: Math.max(40 * k, wx - i.x), fixed: true };
        return i;
      }));
      return;
    }
    if (g.k === "marquee") {
      const m = marquee.current;
      if (m) { m.hidden = false; m.style.transform = `translate(${Math.min(g.x0, sx)}px, ${Math.min(g.y0, sy)}px)`; m.style.width = `${Math.abs(sx - g.x0)}px`; m.style.height = `${Math.abs(sy - g.y0)}px`; }
      const [ax, ay] = toWorld(v, Math.min(g.x0, sx), Math.min(g.y0, sy)), [bx, by] = toWorld(v, Math.max(g.x0, sx), Math.max(g.y0, sy));
      const box: Box = { x: ax, y: ay, w: bx - ax, h: by - ay };
      const ids = [...new Set([...g.base, ...b.items.filter(i => hits(boundsOf(i, b.items), box)).map(i => i.id)])];
      setSel(s => (s.length === ids.length && s.every((id, n) => id === ids[n]) ? s : ids));
    }
  };
  const moveRef = useRef(follow);
  moveRef.current = follow;

  const tidied = (i: Item) => (i.t === "stroke" ? tidyInk(i) : i);

  const onUp = (e: RPointerEvent<HTMLDivElement>) => {
    fingers.current.delete(e.pointerId);
    if (gesture.current?.k === "pinch") { if (!fingers.current.size) gesture.current = null; return; }
    // The last place the pointer reached counts, even if its frame has not come yet.
    if (spotFrame.current) { cancelAnimationFrame(spotFrame.current); spotFrame.current = 0; moveRef.current(); }
    const g = gesture.current; gesture.current = null;
    if (surface.current?.hasPointerCapture(e.pointerId)) surface.current.releasePointerCapture(e.pointerId);
    mark("panning", false); mark("busy", false);
    if (!g || !boardRef.current) return;
    if (g.k === "pen") {
      const k = inkScale(view.now.current.z), d = draft.current; draft.current = null;
      if (d?.t === "stroke") { const made = tidyInk({ ...d, id: uid(), pts: g.pts.length > 2 ? thin(g.pts, 0.6 * k) : g.pts }); change(items => [...items, made]); }
    } else if (g.k === "shape") {
      const d = draft.current; dropDraft();
      if (d && d.t === "shape" && Math.hypot(d.w, d.h) * view.now.current.z > 6) { const it = { ...d, id: uid() }; change(items => [...items, it]); setSel([it.id]); setToolState("select"); }
    } else if (g.k === "link") {
      const d = draft.current; dropDraft(); setSnapId(null);
      if (d && d.t === "link") {
        const geo = linkGeometry(d, boardRef.current.items);
        if (Math.hypot(geo.p1[0] - geo.p0[0], geo.p1[1] - geo.p0[1]) * view.now.current.z > 10) { const it = { ...d, id: uid() }; change(items => [...items, it]); setSel([it.id]); }
      }
    } else if (g.k === "erase") {
      if (boardRef.current.items !== g.snap) remember(g.snap);
    } else if (g.k === "drag" || g.k === "resize" || g.k === "linkend" || g.k === "bend") {
      setSnapId(null);
      const l = lift.current;
      if (g.k === "drag" && l) { slide(null); setItems(items => items.map(i => (l.ids.has(i.id) ? tidied(moveItem(i, l.dx, l.dy)) : i))); }
      if (g.moved) remember(g.snap);
      else if (g.k === "drag" && g.write) { const it = boardRef.current.items.find(i => i.id === g.write); if (it) startEdit(it); }
    } else if (g.k === "marquee" && marquee.current) {
      marquee.current.hidden = true;
    }
  };

  const onDouble = (e: React.MouseEvent<HTMLDivElement>) => {
    const b = boardRef.current; if (!b || editing || tool === "move" || tool === "eraser" || tool === "pen") return;
    const [wx, wy] = worldOf(e);
    const hit = topItemAt(b.items, wx, wy, 6 / view.now.current.z);
    if (hit && isWords(hit)) { setToolState("select"); startEdit(hit); return; }
    if (!hit) addAt(wx, wy, "text");
  };

  const hold = (e: RPointerEvent<SVGElement>, g: Gesture) => {
    e.stopPropagation();
    surface.current!.setPointerCapture(e.pointerId);
    gesture.current = g; mark("busy", true);
  };
  const startResize = (e: RPointerEvent<SVGElement>, id: string) => hold(e, { k: "resize", id, snap: boardRef.current!.items, moved: false });
  /** Takes hold of one end of the picked arrow, or its middle to bend it. */
  const grip = (e: RPointerEvent<SVGElement>, id: string, what: "a" | "b" | "bend") => {
    const snap = boardRef.current!.items;
    hold(e, what === "bend" ? { k: "bend", id, snap, moved: false } : { k: "linkend", id, which: what, snap, moved: false });
  };

  // ---- boards ---------------------------------------------------------------------------------
  const switchTo = async (id: string) => { setMenuOpen(false); if (id === boardRef.current?.id) return; await settle(); await open(id); };
  const addBoard = async () => { setMenuOpen(false); await settle(); await openNew(); };
  const dropBoard = async () => {
    const b = boardRef.current; setMenuOpen(false);
    if (!b || !(await confirmRemoval(`Delete "${b.title}"?`))) return;
    window.clearTimeout(saveTimer.current);
    boardRef.current = null;
    const list = await eraseBoard(b.id);
    await open(list[0]?.id ?? null);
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

  const items = board?.items ?? [];
  const z = view.rest.z;

  // ---- what is picked -------------------------------------------------------------------------
  const picked = useMemo(() => { const on = new Set(sel); return items.filter(i => on.has(i.id)); }, [items, sel]);
  const words = picked.length && picked.every(isWords) ? (picked as Words[]) : [];
  const shapes = picked.filter((i): i is Shape => i.t === "shape" && i.kind !== "arrow");
  const link = picked.length === 1 && picked[0].t === "link" ? (picked[0] as Link) : undefined;
  const geo = link ? linkGeometry(link, items) : null;

  const format = (fn: (i: Words) => Words) => {
    change(list => list.map(i => (sel.includes(i.id) && isWords(i) ? fn(i) : i)));
    // The next text or note starts the way this one was just set.
    const first = words[0];
    if (!first) return;
    const after = fn(first), size = (after.size ?? 16) / (after.k ?? 1);
    if (after.t === "sticky") setNoteStyle(s => wordStyleOf({ ...after, size }, s)); else setTextStyle(s => wordStyleOf({ ...after, size }, s));
  };
  /** Restyles the picked shapes, and the next shapes drawn start the same way. */
  const restyleShapes = (patch: { paint?: Paint; dash?: Dash }) => {
    if (patch.paint) setPaint(patch.paint);
    if (patch.dash) setDash(patch.dash);
    change(list => list.map(i => (sel.includes(i.id) && i.t === "shape" && i.kind !== "arrow" ? { ...i, ...patch, fill: undefined } : i)));
  };
  const patchLink = (patch: Partial<LinkStyle>) => {
    setLk(v => ({ ...v, ...patch }));
    if (link) change(list => list.map(i => (i.id === link.id && i.t === "link" ? { ...i, ...patch } : i)));
  };
  const commitLabel = (text: string) => {
    if (!link || (link.label ?? "") === text.trim()) return;
    change(list => list.map(i => (i.id === link.id && i.t === "link" ? { ...i, label: text.trim() || undefined } : i)));
  };
  const swapEnds = () => { if (link) change(list => list.map(i => (i.id === link.id && i.t === "link" ? { ...i, a: i.b, b: i.a } : i))); };

  // The bar sits just above what is picked, or below it when there is no room above. With many things picked it still sits by their box.
  const around = useMemo((): Box | null => {
    if (!picked.length) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of picked) { const b = boundsOf(i, items); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }, [picked, items]);
  // Many things picked at once share one outline instead of a crowd of boxes.
  const crowd = picked.length > 12 ? around : null;
  const bar = useMemo(() => {
    if (!around || !area.w) return null;
    const { x: x0, y: y0 } = around, x1 = x0 + around.w, y1 = y0 + around.h;
    const v = view.rest, top = y0 * v.z + v.y - 14, bottom = y1 * v.z + v.y + 14, half = Math.min(150, area.w / 2);
    const below = top < 104 && bottom < area.h - 130;
    return { below, style: { left: clamp(((x0 + x1) / 2) * v.z + v.x, half, area.w - half), top: below ? bottom : clamp(top, 104, area.h - 80) } };
  }, [around, area, view.rest]);

  // The page can be left far behind; then one button leads back to what is on it.
  const lost = useMemo(() => {
    if (!items.length || !area.w) return false;
    const v = view.rest, seen: Box = { x: -v.x / v.z, y: -v.y / v.z, w: area.w / v.z, h: area.h / v.z };
    return !items.some(i => hits(boundsOf(i, items), seen));
  }, [items, area, view.rest]);

  const portItem = (() => { const id = snapId ?? (tool === "arrow" ? hoverId : null); return id ? items.find(i => i.id === id) : undefined; })();
  const snapItem = snapId ? items.find(i => i.id === snapId) : undefined, snapBox = snapItem ? boundsOf(snapItem, items) : null;
  const single = tool === "select" && picked.length === 1 && !editing ? picked[0] : undefined;
  const corner: Pt | null = !single || single.t === "stroke" || single.t === "link" ? null : single.t === "text" ? [single.x + single.w, single.y + boundsOf(single).h / 2] : [single.x + single.w, single.y + single.h];

  const shown = penColor(color, dark);
  const cursor = useMemo(() => (tool === "pen" ? dotCursor(penWidth(pen, size) * (z >= 0.8 && z <= 1.25 ? z : 1), shown, true) : tool === "eraser" ? dotCursor(20, dark ? "#d5d7dc" : "#6b7280", false)
    : tool === "move" ? "grab" : tool === "select" ? "default" : tool === "text" ? "text" : "crosshair"), [tool, pen, size, z, shown, dark]);

  const menu = menuOpen ? (
    <div className="wb-card wb-pop" role="menu" aria-label="Boards">
      <div className="wb-pop-list">
        {[...metas].sort((a, b) => b.updated - a.updated).map(m => (
          <button key={m.id} type="button" role="menuitemradio" aria-checked={m.id === board?.id} className="wb-pop-item" onClick={() => void switchTo(m.id)}>
            <span>{m.id === board?.id ? board.title || "Untitled board" : m.title}</span>{m.id === board?.id ? <Check size={14} /> : null}
          </button>
        ))}
      </div>
      <button type="button" role="menuitem" className="wb-pop-item" onClick={() => void addBoard()}><Plus size={15} /><span>New board</span></button>
      <div className="wb-pop-sep" />
      <button type="button" role="menuitem" className={`wb-pop-item wb-pop-more${pagesOpen ? " is-open" : ""}`} aria-expanded={pagesOpen} onClick={() => setPagesOpen(o => !o)}><span className="wb-paperswatch" data-paper={paper} aria-hidden="true" /><span>Page</span><ChevronRight size={14} /></button>
      {pagesOpen ? (
        <div className="wb-papers" role="radiogroup" aria-label="Page">
          {PAPER_LIST.map(p => (
            <button key={p} type="button" role="radio" aria-checked={paper === p} aria-label={PAPER_NAMES[p]} className={`wb-paperpick${paper === p ? " is-on" : ""}`} onClick={() => setPaper(p)} title={PAPER_NAMES[p]}>
              <span className="wb-paperswatch" data-paper={p} aria-hidden="true" />
            </button>
          ))}
        </div>
      ) : null}
      <button type="button" role="menuitem" className="wb-pop-item" onClick={() => { setMenuOpen(false); fit(); }}><Maximize2 size={15} /><span>Fit everything</span><kbd>0</kbd></button>
      <button type="button" role="menuitem" className="wb-pop-item" onClick={() => void copyImage()}><Copy size={15} /><span>Copy as image</span></button>
      <button type="button" role="menuitem" className="wb-pop-item" onClick={() => { setMenuOpen(false); setCollapsed(true); }}><PanelBottomClose size={15} /><span>Hide the tools</span></button>
      <div className="wb-pop-sep" />
      <button type="button" role="menuitem" className="wb-pop-item is-danger" onClick={() => void dropBoard()}><Trash2 size={15} /><span>Delete this board</span></button>
    </div>
  ) : null;

  return (
    <div data-paper={paper} className={`wb${dark ? " is-dark" : ""}`} ref={root} tabIndex={-1} data-testid="whiteboard" role="application" aria-label="Whiteboard">
      <div className="wb-surface" ref={surface} style={{ cursor }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onMouseDown={e => e.preventDefault()} onDoubleClick={onDouble} onContextMenu={e => e.preventDefault()}>
        <div className="wb-page" data-paper={paper} ref={paperEl} aria-hidden="true" />
        <canvas className="wb-canvas wb-sheet" ref={canvas.base} aria-hidden="true" />
        <canvas className="wb-canvas wb-sheet" ref={canvas.lifted} hidden aria-hidden="true" />
        <canvas className="wb-canvas" ref={canvas.live} aria-hidden="true" />
        <div className="wb-world" ref={world}>
          {items.map(it => (isWords(it) ? <WordsItem key={it.id} it={it} dark={dark} editing={editing === it.id} onSize={onSize} onDone={onDone} /> : null))}
        </div>
        <svg className="wb-svg" width="100%" height="100%">
          <g ref={overlay}>
            <g ref={pickedEl}>
              {crowd ? <rect className="wb-sel" x={crowd.x - 5 / z} y={crowd.y - 5 / z} width={crowd.w + 10 / z} height={crowd.h + 10 / z} rx={5 / z} fill="none" vectorEffect="non-scaling-stroke" /> : picked.map(i => (i.t === "link" ? <path key={i.id} className="wb-linkhalo" d={linkGeometry(i, items).path} fill="none" strokeWidth={i.size + 8 / z} />
                : i.id === editing ? null : (b => <rect key={i.id} className="wb-sel" x={b.x - 5 / z} y={b.y - 5 / z} width={b.w + 10 / z} height={b.h + 10 / z} rx={5 / z} fill="none" vectorEffect="non-scaling-stroke" />)(boundsOf(i, items))))}
            </g>
            {portItem ? portsOf(boundsOf(portItem, items)).map(p => <circle key={p.side} className="wb-port" cx={p.at[0]} cy={p.at[1]} r={4.5 / z} vectorEffect="non-scaling-stroke" />) : null}
            {snapBox ? <rect className="wb-snap" x={snapBox.x - 5 / z} y={snapBox.y - 5 / z} width={snapBox.w + 10 / z} height={snapBox.h + 10 / z} rx={8 / z} fill="none" vectorEffect="non-scaling-stroke" /> : null}
            {geo && link ? ([["a", geo.p0], ["b", geo.p1], ["bend", geo.mid]] as const).map(([what, at]) => (
              <g key={what} className="wb-grip" onPointerDown={e => grip(e, link.id, what)}><circle className="wb-reach" cx={at[0]} cy={at[1]} r={13 / z} /><circle className={`wb-handle${what === "bend" ? " wb-bend" : ""}`} cx={at[0]} cy={at[1]} r={5 / z} vectorEffect="non-scaling-stroke" /></g>
            )) : null}
            {corner && single ? <g className="wb-grip wb-square" onPointerDown={e => startResize(e, single.id)}><circle className="wb-reach" cx={corner[0] + 5 / z} cy={corner[1] + (single.t === "text" ? 0 : 5 / z)} r={13 / z} /><circle className="wb-handle" cx={corner[0] + 5 / z} cy={corner[1] + (single.t === "text" ? 0 : 5 / z)} r={5 / z} vectorEffect="non-scaling-stroke" /></g> : null}
          </g>
        </svg>
        <div className="wb-marquee" ref={marquee} hidden />
        {board && !items.length ? <p className="wb-hint">Draw anywhere, or press <kbd>T</kbd> and click to write</p> : null}
      </div>

      <header className="wb-top">
        <button type="button" className="wb-back" onClick={() => void settle().then(onClose)} aria-label="Back to notes" title="Back to notes"><ArrowLeft size={18} strokeWidth={1.6} /></button>
        <input className="wb-title" value={board?.title ?? ""} placeholder="Untitled board" aria-label="Board name" spellCheck={false}
          onChange={e => { const b = boardRef.current; if (b) { boardRef.current = { ...b, title: e.target.value }; setBoard(boardRef.current); } }}
          onKeyDown={e => { if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }} />
      </header>

      {bar ? (
        <SelectionBar style={bar.style} below={bar.below} dark={dark} editing={!!editing} ids={sel.join()} words={words} shapes={words.length ? [] : shapes} link={link} color={picked[0].color}
          onColor={recolor} onWords={patch => format(i => ({ ...i, ...patch }))} onStep={dir => format(i => ({ ...i, size: stepSize((i.size ?? 16) / (i.k ?? 1), dir) * (i.k ?? 1) }))}
          onShape={restyleShapes} onLink={patchLink} onLabel={commitLabel} onSwap={swapEnds} onCopy={duplicate} onRemove={removeSelected} />
      ) : null}

      {past.current.length || future.current.length ? (
        <div className="wb-ghosts wb-hist" role="group" aria-label="History">
          <button type="button" onClick={undo} disabled={!past.current.length} aria-label="Undo" title="Undo (Ctrl Z)"><Undo2 size={17} strokeWidth={1.6} /></button>
          <button type="button" onClick={redo} disabled={!future.current.length} aria-label="Redo" title="Redo (Ctrl Shift Z)"><Redo2 size={17} strokeWidth={1.6} /></button>
        </div>
      ) : null}
      <div className="wb-ghosts wb-zoom" role="group" aria-label="Zoom">
        <button type="button" onClick={() => centreZoom(0.8)} disabled={z <= MIN_Z} aria-label="Zoom out" title="Zoom out"><Minus size={16} strokeWidth={1.6} /></button>
        <button type="button" className="wb-pct" ref={pct} onClick={() => view.glide(zoomAt(view.now.current, area.w / 2, area.h / 2, 1 / view.now.current.z), area.w, area.h)} title="Back to 100%" />
        <button type="button" onClick={() => centreZoom(1.25)} disabled={z >= MAX_Z} aria-label="Zoom in" title="Zoom in"><Plus size={16} strokeWidth={1.6} /></button>
      </div>

      <div className="wb-dockwrap">
        {lost ? <button type="button" className="wb-card wb-lost" onClick={fit}>Back to your drawing</button> : null}
        <Toolbar tool={tool} onTool={setTool} pen={pen} onPen={setPen} shape={shape} onShape={k => setShape(k as typeof shape)} paint={paint} onPaint={setPaint} dash={dash} onDash={setDash}
          color={color} shown={shown} onColor={recolor} size={size} onSize={setSize} cardOpen={cardOpen} onCard={o => { setCardOpen(o); if (o) setMenuOpen(false); }} collapsed={collapsed} onCollapsed={setCollapsed}
          menuOpen={menuOpen} onMenu={() => { setCardOpen(false); setMenuOpen(o => !o); }} menu={menu} />
      </div>

      {toast ? <div className="wb-toast" role="status">{toast}</div> : null}
    </div>
  );
}
