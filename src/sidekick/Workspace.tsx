// The Sidekick workspace: a light dotted board beside the note. Excerpts cut from the note sit here
// with a tab that leads back to their source; comments hang off them in speech bubbles; text boxes,
// pictures, handwriting and link lines fill in the thinking around them.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowUpRight, ImagePlus, Maximize, MessageSquarePlus, Minus, PenLine, Plus, Search, Trash2, Type } from "lucide-react";
import { importImageFromBytes } from "../lib/api";
import { mediaSrc } from "../lib/mediaSrc";
import { cleanClip, markWords } from "./clip";
import {
  TONES, anchor, bubbleNeck, clampZoom, curve, inkPath, moveItem, removeItem,
  type Box, type Item, type SidekickDoc, type Tone, type View,
} from "./sidekickModel";

export type WorkspaceApi = {
  toBoard: (p: { x: number; y: number }) => { x: number; y: number };
  centre: () => { x: number; y: number };
  /** Where an item is on screen right now. */
  screenBox: (id: string) => DOMRect | null;
};

type Selection = { kind: "item" | "link" | "stroke"; id: string } | null;
type Drag =
  | { kind: "pan"; x0: number; y0: number; view: View }
  | { kind: "move"; id: string; x0: number; y0: number; dx: number; dy: number; moved: boolean }
  | { kind: "width"; id: string; x0: number; w0: number; w: number }
  | { kind: "link"; from: string; x: number; y: number }
  | { kind: "ink"; points: [number, number][] };

const newId = () => crypto.randomUUID();
const WIDTHS = { excerpt: 240, comment: 180, text: 200, image: 220 };

export function Workspace({ doc, onChange, onFind, findLabel, onSelectItem, apiRef }: {
  doc: SidekickDoc;
  onChange: (doc: SidekickDoc) => void;
  /** The tab on an excerpt: show where it came from in the note. */
  onFind: (item: Item) => void;
  /** Document boards can bring a selected passage into Ask. */
  findLabel?: string;
  onSelectItem?: (id: string | null) => void;
  apiRef?: React.MutableRefObject<WorkspaceApi | null>;
}) {
  const space = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(() => doc.view ?? { x: 40, y: 30, zoom: 1 });
  const [tool, setTool] = useState<"select" | "ink">("select");
  const [inkTone, setInkTone] = useState<Tone>("violet");
  const [selection, setSelection] = useState<Selection>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [heights, setHeights] = useState<Record<string, number>>({});
  const latest = useRef(doc);
  latest.current = doc;
  const viewRef = useRef(view);
  viewRef.current = view;

  const select = useCallback((s: Selection) => {
    setSelection(s);
    onSelectItem?.(s?.kind === "item" ? s.id : null);
  }, [onSelectItem]);

  // Remember the view with the board, but only after it has settled.
  useEffect(() => {
    const t = window.setTimeout(() => {
      const v = latest.current.view;
      if (!v || v.x !== view.x || v.y !== view.y || v.zoom !== view.zoom) onChange({ ...latest.current, view });
    }, 600);
    return () => window.clearTimeout(t);
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps

  const toBoard = useCallback((p: { x: number; y: number }) => {
    const r = space.current!.getBoundingClientRect(), v = viewRef.current;
    return { x: (p.x - r.left - v.x) / v.zoom, y: (p.y - r.top - v.y) / v.zoom };
  }, []);
  if (apiRef) apiRef.current = {
    toBoard,
    centre: () => { const r = space.current!.getBoundingClientRect(); return toBoard({ x: r.left + r.width / 2, y: r.top + r.height / 2 }); },
    screenBox: id => space.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`)?.getBoundingClientRect() ?? null,
  };

  // ---------- Changing the board ----------
  const patch = (id: string, change: Partial<Item>) => onChange({ ...latest.current, items: latest.current.items.map(i => i.id === id ? { ...i, ...change } : i) });
  const add = (item: Omit<Item, "id">, edit = false) => {
    const id = newId();
    onChange({ ...latest.current, items: [...latest.current.items, { ...item, id }] });
    select({ kind: "item", id });
    if (edit) setEditing(id);
    return id;
  };
  const remove = useCallback((s: Selection) => {
    if (!s) return;
    const d = latest.current;
    if (s.kind === "item") onChange(removeItem(d, s.id));
    if (s.kind === "link") onChange({ ...d, links: d.links.filter(l => l.id !== s.id) });
    if (s.kind === "stroke") onChange({ ...d, ink: d.ink.filter(k => k.id !== s.id) });
    select(null);
  }, [onChange, select]);

  const addText = (at?: { x: number; y: number }) => {
    const p = at ?? apiRef?.current?.centre() ?? { x: 100, y: 100 };
    add({ kind: "text", x: Math.round(p.x - 90), y: Math.round(p.y - 20), w: WIDTHS.text, text: "", tone: "cyan" }, true);
  };
  const addComment = (on: Item) => {
    const h = heights[on.id] ?? 80;
    add({ kind: "comment", x: on.x + on.w + 56, y: on.y + Math.max(0, h / 2 - 34), w: WIDTHS.comment, text: "", tone: on.tone, on: on.id }, true);
  };
  async function addPicture(file: File, at?: { x: number; y: number }) {
    const data = await new Promise<string>((ok, fail) => {
      const r = new FileReader(); r.onload = () => ok(String(r.result).split(",")[1] ?? ""); r.onerror = () => fail(r.error); r.readAsDataURL(file);
    });
    try {
      const media = await importImageFromBytes(file.name || "picture.png", data);
      const p = at ?? apiRef?.current?.centre() ?? { x: 100, y: 100 };
      add({ kind: "image", x: Math.round(p.x - WIDTHS.image / 2), y: Math.round(p.y - 80), w: WIDTHS.image, text: file.name, src: media.media_url, tone: "amber" });
    } catch { /* not available outside the app */ }
  }
  const picker = useRef<HTMLInputElement>(null);

  // ---------- Pointer ----------
  function startPan(e: ReactPointerEvent) {
    setDrag({ kind: "pan", x0: e.clientX, y0: e.clientY, view });
  }
  function down(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0 && e.button !== 1) return;
    space.current?.focus({ preventScroll: true });
    const target = e.target as Element;
    if (tool === "ink" && e.button === 0) {
      const p = toBoard({ x: e.clientX, y: e.clientY });
      setDrag({ kind: "ink", points: [[p.x, p.y]] });
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    if (target.closest("[data-item], .sk-line-hit, .sk-stroke, .sk-rail, .sk-bar, textarea, button")) return;
    if (editing) setEditing(null);
    select(null);
    startPan(e);
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function itemDown(e: ReactPointerEvent<HTMLElement>, item: Item) {
    if (tool === "ink" || e.button !== 0 || (e.target as Element).closest("textarea, button, .sk-port, .sk-width")) return;
    e.stopPropagation();
    if (editing && editing !== item.id) setEditing(null);
    select({ kind: "item", id: item.id });
    setDrag({ kind: "move", id: item.id, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0, moved: false });
    space.current?.setPointerCapture(e.pointerId);
  }
  function move(e: ReactPointerEvent<HTMLDivElement>) {
    if (!drag) return;
    if (drag.kind === "pan") setView({ ...drag.view, x: drag.view.x + e.clientX - drag.x0, y: drag.view.y + e.clientY - drag.y0 });
    else if (drag.kind === "move") {
      const dx = (e.clientX - drag.x0) / view.zoom, dy = (e.clientY - drag.y0) / view.zoom;
      setDrag({ ...drag, dx, dy, moved: drag.moved || Math.hypot(dx, dy) > 2 });
    } else if (drag.kind === "width") setDrag({ ...drag, w: Math.max(120, Math.min(640, drag.w0 + (e.clientX - drag.x0) / view.zoom)) });
    else if (drag.kind === "link") setDrag({ ...drag, x: e.clientX, y: e.clientY });
    else if (drag.kind === "ink") { const p = toBoard({ x: e.clientX, y: e.clientY }); setDrag({ ...drag, points: [...drag.points, [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]] }); }
  }
  function up(e: ReactPointerEvent<HTMLDivElement>) {
    if (!drag) return;
    const d = latest.current;
    if (drag.kind === "move" && drag.moved) onChange(moveItem(d, drag.id, Math.round(drag.dx), Math.round(drag.dy)));
    if (drag.kind === "width") patch(drag.id, { w: Math.round(drag.w) });
    if (drag.kind === "link") {
      const to = (document.elementFromPoint(e.clientX, e.clientY) as Element | null)?.closest<HTMLElement>("[data-item]")?.dataset.item;
      if (to && to !== drag.from && !d.links.some(l => (l.from === drag.from && l.to === to) || (l.from === to && l.to === drag.from))) {
        onChange({ ...d, links: [...d.links, { id: newId(), from: drag.from, to }] });
      }
    }
    if (drag.kind === "ink" && drag.points.length > 1) onChange({ ...d, ink: [...d.ink, { id: newId(), tone: inkTone, width: 2.2, points: drag.points }] });
    setDrag(null);
  }

  // Wheel scrolls the board; with Ctrl it zooms around the pointer.
  useEffect(() => {
    const el = space.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest("textarea")) return;
      e.preventDefault();
      const v = viewRef.current;
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect(), at = { x: e.clientX - r.left, y: e.clientY - r.top };
        const zoom = clampZoom(v.zoom * Math.exp(-e.deltaY * 0.0015));
        setView({ zoom, x: at.x - (at.x - v.x) * zoom / v.zoom, y: at.y - (at.y - v.y) * zoom / v.zoom });
      } else setView({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const zoomBy = (f: number) => {
    const r = space.current!.getBoundingClientRect(), at = { x: r.width / 2, y: r.height / 2 };
    setView(v => { const zoom = clampZoom(v.zoom * f); return { zoom, x: at.x - (at.x - v.x) * zoom / v.zoom, y: at.y - (at.y - v.y) * zoom / v.zoom }; });
  };
  const fit = () => {
    const items = latest.current.items;
    const r = space.current!.getBoundingClientRect();
    if (!items.length) { setView({ x: 40, y: 30, zoom: 1 }); return; }
    const left = Math.min(...items.map(i => i.x)), top = Math.min(...items.map(i => i.y));
    const right = Math.max(...items.map(i => i.x + i.w)), bottom = Math.max(...items.map(i => i.y + (heights[i.id] ?? 80)));
    const zoom = clampZoom(Math.min((r.width - 80) / (right - left), (r.height - 80) / (bottom - top), 1.4));
    setView({ zoom, x: (r.width - (right - left) * zoom) / 2 - left * zoom, y: (r.height - (bottom - top) * zoom) / 2 - top * zoom });
  };

  // ---------- Keys and pasting ----------
  function keys(e: React.KeyboardEvent) {
    if ((e.target as Element).closest("textarea")) return;
    if ((e.key === "Delete" || e.key === "Backspace") && selection) { e.preventDefault(); remove(selection); }
    if (e.key === "Escape") { select(null); setTool("select"); }
    if (e.key.toLowerCase() === "p" && !e.ctrlKey) setTool(t => t === "ink" ? "select" : "ink");
    if (e.key.toLowerCase() === "t" && !e.ctrlKey) { e.preventDefault(); addText(); }
  }
  function paste(e: React.ClipboardEvent) {
    if ((e.target as Element).closest("textarea")) return;
    const file = Array.from(e.clipboardData.files).find(f => f.type.startsWith("image/"));
    if (file) { e.preventDefault(); void addPicture(file); return; }
    const text = e.clipboardData.getData("text/plain").trim();
    if (text) { e.preventDefault(); const p = apiRef?.current?.centre() ?? { x: 100, y: 100 }; add({ kind: "text", x: Math.round(p.x - 90), y: Math.round(p.y - 20), w: WIDTHS.text, text, tone: "cyan" }); }
  }

  // ---------- Drawing ----------
  const shown = (item: Item): Item => {
    if (drag?.kind === "move" && (item.id === drag.id || item.on === drag.id)) return { ...item, x: item.x + drag.dx, y: item.y + drag.dy };
    if (drag?.kind === "width" && item.id === drag.id) return { ...item, w: drag.w };
    return item;
  };
  const box = (item: Item): Box => { const s = shown(item); return { x: s.x, y: s.y, w: s.w, h: heights[item.id] ?? 60 }; };
  const byId = new Map(doc.items.map(i => [i.id, i]));
  const selectedItem = selection?.kind === "item" ? byId.get(selection.id) : undefined;

  return (
    <div className="sk-space" ref={space} tabIndex={0} data-tool={tool} data-panning={drag?.kind === "pan" || undefined}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => setDrag(null)} onKeyDown={keys} onPaste={paste}
      onDoubleClick={e => { if (tool === "select" && !(e.target as Element).closest("[data-item], .sk-rail, .sk-bar")) addText(toBoard({ x: e.clientX, y: e.clientY })); }}
      style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${18 * view.zoom}px ${18 * view.zoom}px` }}>
      <div className="sk-world" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
        <svg className="sk-lines" aria-hidden="true">
          <defs>
            <marker id="sk-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
              <path d="M1.5 1.5 L8.5 5 L1.5 8.5" className="sk-arrow-head" />
            </marker>
          </defs>
          {doc.items.filter(i => i.on && byId.has(i.on)).map(c => (
            <path key={`b-${c.id}`} className="sk-neck" d={bubbleNeck(box(byId.get(c.on!)!), box(c))} />
          ))}
          {doc.links.map(l => {
            const a = byId.get(l.from), b = byId.get(l.to);
            if (!a || !b) return null;
            const A = box(a), B = box(b);
            const pa = anchor(A, { x: B.x + B.w / 2, y: B.y + B.h / 2 }), pb = anchor(B, { x: A.x + A.w / 2, y: A.y + A.h / 2 });
            const d = curve(pa, pb);
            const chosen = selection?.kind === "link" && selection.id === l.id;
            return (
              <g key={l.id} className="sk-link" data-selected={chosen || undefined}>
                <path d={d} className="sk-line" markerEnd="url(#sk-arrow)" />
                <path d={d} className="sk-line-hit" onPointerDown={e => { e.stopPropagation(); select({ kind: "link", id: l.id }); }} />
              </g>
            );
          })}
          {doc.ink.map(k => (
            <path key={k.id} className="sk-stroke" data-tone={k.tone} data-selected={(selection?.kind === "stroke" && selection.id === k.id) || undefined}
              d={inkPath(k.points)} strokeWidth={k.width}
              onPointerDown={e => { if (tool === "select") { e.stopPropagation(); select({ kind: "stroke", id: k.id }); } }} />
          ))}
          {drag?.kind === "ink" && <path className="sk-stroke" data-tone={inkTone} d={inkPath(drag.points)} strokeWidth={2.2} />}
          {drag?.kind === "link" && (() => {
            const a = byId.get(drag.from);
            if (!a) return null;
            const p = toBoard({ x: drag.x, y: drag.y });
            return <path className="sk-line is-draft" d={curve(anchor(box(a), p), p)} />;
          })()}
        </svg>

        {doc.items.map(item => (
          <WorkspaceItem key={item.id} item={shown(item)} selected={selectedItem?.id === item.id} editing={editing === item.id}
            moving={drag?.kind === "move" && drag.id === item.id && drag.moved}
            onDown={e => itemDown(e, item)}
            onEdit={() => { if (item.kind === "text" || item.kind === "comment") { setEditing(item.id); select({ kind: "item", id: item.id }); } else if (item.kind === "excerpt" && !findLabel) onFind(item); }}
            onText={text => patch(item.id, { text })}
            onDone={() => { setEditing(null); if (!latest.current.items.find(i => i.id === item.id)?.text.trim() && (item.kind === "text" || item.kind === "comment")) remove({ kind: "item", id: item.id }); }}
            onFind={() => onFind(item)} findLabel={findLabel}
            onComment={() => addComment(item)}
            onHeight={h => setHeights(cur => cur[item.id] === h ? cur : { ...cur, [item.id]: h })}
            onLinkStart={e => { e.stopPropagation(); setDrag({ kind: "link", from: item.id, x: e.clientX, y: e.clientY }); space.current?.setPointerCapture(e.pointerId); }}
            onWidthStart={e => { e.stopPropagation(); setDrag({ kind: "width", id: item.id, x0: e.clientX, w0: item.w, w: item.w }); space.current?.setPointerCapture(e.pointerId); }} />
        ))}
      </div>

      {/* Edge toolbar, like the slim tool column in a reading workspace. */}
      <div className="sk-rail" role="toolbar" aria-label="Sidekick tools" aria-orientation="horizontal">
        <button type="button" title="Add a text box (T)" aria-label="Add a text box" onClick={() => addText()}><Type size={16} /><small>Text</small></button>
        <button type="button" title="Write by hand (P)" aria-label="Write by hand" aria-pressed={tool === "ink"} onClick={() => setTool(t => t === "ink" ? "select" : "ink")}><PenLine size={16} /><small>Ink</small></button>
        <button type="button" title="Add a picture (or paste one)" aria-label="Add a picture" onClick={() => picker.current?.click()}><ImagePlus size={16} /><small>Picture</small></button>
        <i />
        <button type="button" title="Zoom in" aria-label="Zoom in" onClick={() => zoomBy(1.2)}><Plus size={16} /></button>
        <button type="button" title="Zoom out" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.2)}><Minus size={16} /></button>
        <button type="button" title="Show everything" aria-label="Show everything" onClick={fit}><Maximize size={15} /></button>
        <input ref={picker} type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; if (f) void addPicture(f); e.target.value = ""; }} />
      </div>

      {tool === "ink" && (
        <div className="sk-bar" role="toolbar" aria-label="Ink colour">
          <span>Ink</span>
          {TONES.map(t => <button key={t} type="button" data-tone={t} aria-label={t} aria-pressed={inkTone === t} onClick={() => setInkTone(t)} />)}
          <button type="button" className="sk-bar-text" onClick={() => setTool("select")}>Done</button>
        </div>
      )}
      {tool === "select" && selection && (
        <div className="sk-bar" role="toolbar" aria-label="Selection">
          {selectedItem && selectedItem.kind !== "image" && TONES.map(t => (
            <button key={t} type="button" data-tone={t} aria-label={t} aria-pressed={selectedItem.tone === t} onClick={() => patch(selectedItem.id, { tone: t })} />
          ))}
          {selectedItem && (selectedItem.kind === "excerpt" || (findLabel && selectedItem.kind !== "image" && selectedItem.text.trim())) && (
            <button type="button" className="sk-bar-text" title={findLabel} onClick={() => onFind(selectedItem)}>
              {findLabel ? <ArrowUpRight size={13} /> : <Search size={13} />} {findLabel ?? "Find in note"}
            </button>
          )}
          {selectedItem?.kind === "excerpt" && <>
            <button type="button" className="sk-bar-text" onClick={() => addComment(selectedItem)}><MessageSquarePlus size={13} /> Comment</button>
          </>}
          <button type="button" className="sk-bar-icon" aria-label="Delete" title="Delete (Del)" onClick={() => remove(selection)}><Trash2 size={14} /></button>
        </div>
      )}

      {!doc.items.length && !doc.ink.length && (
        <div className="sk-empty" aria-hidden="true">
          <p><strong>Your thinking space</strong>{findLabel ? "Clip a selection or paste text here." : "Select words in the note, then drag them here."}<br />Double-click to write. Press P to draw.</p>
        </div>
      )}
    </div>
  );
}

function WorkspaceItem({ item, selected, editing, moving, onDown, onEdit, onText, onDone, onFind, findLabel, onComment, onHeight, onLinkStart, onWidthStart }: {
  item: Item; selected: boolean; editing: boolean; moving: boolean;
  onDown: (e: ReactPointerEvent<HTMLElement>) => void; onEdit: () => void; onText: (t: string) => void; onDone: () => void;
  onFind: () => void; findLabel?: string; onComment: () => void; onHeight: (h: number) => void;
  onLinkStart: (e: ReactPointerEvent<HTMLElement>) => void; onWidthStart: (e: ReactPointerEvent<HTMLElement>) => void;
}) {
  const el = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const node = el.current;
    if (!node) return;
    const ro = new ResizeObserver(() => onHeight(node.offsetHeight));
    ro.observe(node);
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const t = input.current;
    if (t) { t.style.height = "0"; t.style.height = t.scrollHeight + "px"; }
  }, [editing, item.text, item.w]);
  useEffect(() => { if (editing) { input.current?.focus(); const n = input.current?.value.length ?? 0; input.current?.setSelectionRange(n, n); } }, [editing]);

  return (
    <div ref={el} className="sk-item" data-item={item.id} data-kind={item.kind} data-tone={item.tone} data-selected={selected || undefined}
      data-moving={moving || undefined} style={{ left: item.x, top: item.y, width: item.w }}
      onPointerDown={onDown} onDoubleClick={e => { e.stopPropagation(); onEdit(); }}>
      {item.kind === "excerpt" && <>
        {item.html
          ? <div className="sk-clip folio-prose"><div className="ProseMirror" dangerouslySetInnerHTML={{ __html: markWords(cleanClip(item.html)) }} /></div>
          : <p className="sk-clip-plain"><span className="sk-mark">{item.text}</span></p>}
        {item.source && <button type="button" className="sk-source" title={findLabel ?? "Show where this came from"}
          aria-label={findLabel && findLabel + " (" + (item.source.title || "Untitled") + ")"}
          onClick={onFind} onPointerDown={e => e.stopPropagation()}>{item.source.title || "Untitled"} ↗</button>}
      </>}
      {(item.kind === "text" || item.kind === "comment") && (editing
        ? <textarea ref={input} className="sk-write" value={item.text} placeholder={item.kind === "comment" ? "Your comment…" : "Write…"} rows={1}
            onChange={e => onText(e.target.value)} onBlur={onDone}
            onKeyDown={e => { e.stopPropagation(); if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }} />
        : <div className="sk-words">{item.text}</div>)}
      {item.kind === "image" && item.src && <img src={mediaSrc(item.src)} alt={item.text || "Picture"} draggable={false} />}

      {!editing && <>
        <span className="sk-port" title="Drag to link to another item" onPointerDown={onLinkStart} />
        {item.kind === "excerpt" && <button type="button" className="sk-add-comment" title="Add a comment" aria-label="Add a comment"
          onPointerDown={e => e.stopPropagation()} onClick={onComment}><MessageSquarePlus size={12} /></button>}
        {selected && <span className="sk-width" title="Drag to change the width" onPointerDown={onWidthStart} />}
      </>}
    </div>
  );
}
