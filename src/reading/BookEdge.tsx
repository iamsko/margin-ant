import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, ChevronsLeft, X } from "lucide-react";
import type { Book } from "./books";
import type { Place } from "./locations";
import type { ReflowDocument } from "./reflow";
import { getPdfThumbnail } from "./pdfEngine";
import "./bookEdge.css";

export interface BookEdgeEdition {
  pageCount: number;
  currentPage: number;
  getPage: (index: number) => { place: Place; text: string; title?: string };
}

interface Props {
  book: Book;
  titles: string[];
  section: number;
  reflow: ReflowDocument | null;
  getPlace: () => Place;
  onJump: (place: Place) => void;
  printed?: BookEdgeEdition | null;
}

type Scope = "book" | "chapter";
type OpenMode = "held" | "pinned";
type Leaf = { text?: string[]; image?: string; place: Place; error?: boolean };
type Drag = {
  id: number; x: number; y: number; lastY: number; position: number;
  started: boolean; pinned: boolean; timer?: number; total: number; height: number;
};
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const clean = (value: string) => value.replace(/\s+/g, " ").trim();

function paragraphs(html: string, heading: string): string[] {
  const template = document.createElement("template");
  template.innerHTML = html;
  const result: string[] = [];
  let length = 0;
  for (const node of template.content.querySelectorAll("p, li, blockquote, figcaption, td, h1, h2, h3, pre")) {
    if (node.querySelector("p, li, blockquote, td")) continue;
    const line = clean(node.textContent || "");
    if (!line || (!result.length && line === clean(heading))) continue;
    result.push(line.slice(0, 550 - length));
    length += line.length;
    if (length >= 550 || result.length === 5) break;
  }
  if (!result.length) {
    const text = clean(template.content.textContent || "");
    if (text && text !== clean(heading)) result.push(text.slice(0, 550));
  }
  return result;
}

export function BookEdge({ book, titles, section, reflow, getPlace, onJump, printed }: Props) {
  const dialogId = useId();
  const headingId = useId();
  const rail = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const drag = useRef<Drag | null>(null);
  const ignoreClick = useRef(false);
  const origin = useRef<{ place: Place; leaf: number }>({ place: { section, fraction: 0 }, leaf: 0 });
  const [mode, setMode] = useState<OpenMode | null>(null);
  const [scope, setScope] = useState<Scope>("book");
  const [selected, setSelected] = useState(0);
  const [fine, setFine] = useState(false);
  const [overOpen, setOverOpen] = useState(false);
  const [generation, setGeneration] = useState(0);
  const [, renderCache] = useState(0);
  const cache = useRef(new Map<string, Leaf>());
  const queue = useRef(Promise.resolve());
  const edition = useRef(printed);
  edition.current = printed;
  const useLeaves = scope === "chapter" && !!printed;
  const total = useLeaves ? printed.pageCount : titles.length;
  const index = clamp(selected, 0, Math.max(0, total - 1));
  const originIndex = clamp(useLeaves ? origin.current.leaf : origin.current.place.section, 0, Math.max(0, total - 1));
  const unit = book.format === "pdf" || useLeaves ? "Page" : book.format === "epub" ? "Chapter" : "Section";
  const label = (i: number) => unit + " " + (i + 1);
  const hasLeafChoice = Boolean(printed && printed.pageCount > 1);
  const key = (i: number) => scope + ":" + i;

  useEffect(() => {
    if (!mode || !total) return;
    const abort = new AbortController();
    const signal = abort.signal;
    const load = async (i: number): Promise<Leaf> => {
      const place = { section: i, fraction: 0 };
      if (useLeaves && edition.current) {
        const leaf = edition.current.getPage(i);
        return { place: leaf.place, text: [clean(leaf.text).slice(0, 550)].filter(Boolean) };
      }
      if (book.format === "pdf") return { place, image: await getPdfThumbnail(book, i, signal) };
      if (!reflow) throw new Error("Text is unavailable.");
      const page = await reflow.load(i);
      try { signal.throwIfAborted(); return { place, text: paragraphs(page.html, titles[i] || "") }; }
      finally { page.release(); }
    };
    // Scrubbing commonly crosses dozens of sections in a single gesture. Only the
    // smallest current set is rendered; EPUB loads share one bounded work queue.
    const timer = window.setTimeout(() => {
      queue.current = queue.current.then(async () => {
        for (const i of [index, index - 1, index + 1]) {
          if (signal.aborted) return;
          if (i < 0 || i >= total) continue;
          const id = scope + ":" + i;
          const prior = cache.current.get(id);
          if (prior) { cache.current.delete(id); cache.current.set(id, prior); continue; }
          let leaf: Leaf;
          try { leaf = await load(i); }
          catch { if (signal.aborted) return; leaf = { place: { section: i, fraction: 0 }, error: true }; }
          if (signal.aborted) return;
          cache.current.set(id, leaf);
          if (cache.current.size > 9) cache.current.delete(cache.current.keys().next().value!);
          renderCache(n => n + 1);
        }
      });
    }, 42);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [mode, total, scope, index, generation, book.id, book.format, reflow, titles, useLeaves]);

  function open(next: OpenMode) {
    const original = getPlace();
    origin.current = { place: original, leaf: printed?.currentPage || 0 };
    const printedPages = Boolean(printed && printed.pageCount > 1);
    setScope(printedPages ? "chapter" : "book");
    setSelected(printedPages ? origin.current.leaf : original.section);
    setFine(false);
    setOverOpen(false);
    cache.current.clear();
    setGeneration(n => n + 1);
    setMode(next);
    if (next === "pinned") requestAnimationFrame(() => slider.current?.focus({ preventScroll: true }));
  }

  function clearDrag() {
    const current = drag.current;
    if (!current) return;
    clearTimeout(current.timer);
    drag.current = null;
    if (handle.current?.hasPointerCapture(current.id)) handle.current.releasePointerCapture(current.id);
  }
  function dismiss(restoreFocus = true) {
    clearDrag();
    setMode(null);
    cache.current.clear();
    if (restoreFocus) handle.current?.focus({ preventScroll: true });
  }
  function commit(i = index) {
    const leaf = cache.current.get(key(i));
    if (useLeaves && leaf?.error) return;
    const place = i === originIndex ? origin.current.place : useLeaves && printed
      ? (leaf?.place ?? printed.getPage(i).place) : { section: i, fraction: 0 };
    dismiss(false);
    onJump(place);
    requestAnimationFrame(() => rail.current?.parentElement?.querySelector<HTMLElement>(".reader-scroll")?.focus({ preventScroll: true }));
  }

  useEffect(() => {
    if (!mode) return;
    const cancel = () => { ignoreClick.current = true; dismiss(false); };
    const outside = (e: PointerEvent) => { if (!rail.current?.contains(e.target as Node)) cancel(); };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault(); e.stopPropagation(); ignoreClick.current = true; dismiss();
    };
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape, true);
    document.addEventListener("pointerdown", outside, true);
    return () => {
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape, true);
      document.removeEventListener("pointerdown", outside, true);
    };
  }, [mode]);
  useEffect(() => () => { clearTimeout(drag.current?.timer); }, []);

  function start(e: ReactPointerEvent<HTMLButtonElement>) {
    if (!e.isPrimary || e.button !== 0 || drag.current) return;
    ignoreClick.current = false;
    const usePrinted = mode ? useLeaves : hasLeafChoice;
    const initial = mode ? index : usePrinted ? printed!.currentPage : getPlace().section;
    const current: Drag = { id: e.pointerId, x: e.clientX, y: e.clientY, lastY: e.clientY, position: initial,
      pinned: mode === "pinned", started: false, total: usePrinted ? printed!.pageCount : titles.length,
      height: rail.current?.clientHeight || 400 };
    drag.current = current;
    e.currentTarget.setPointerCapture(e.pointerId);
    current.timer = window.setTimeout(() => {
      if (drag.current !== current) return;
      current.started = true;
      if (!current.pinned) open("held");
    }, 190);
  }
  function move(e: ReactPointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (!current || current.id !== e.pointerId) return;
    if (!current.started) {
      if (Math.hypot(e.clientX - current.x, e.clientY - current.y) < 6) return;
      clearTimeout(current.timer);
      current.started = true;
      if (!current.pinned) open("held");
    }
    const overTarget = !current.pinned && isOpenTarget(e.clientX, e.clientY);
    setOverOpen(overTarget);
    if (overTarget) {
      current.lastY = e.clientY;
      return;
    }
    const inward = clamp((current.x - e.clientX) / 115, 0, 1);
    const coarse = Math.max(1 / 24, (current.total - 1) / Math.max(110, current.height * .55));
    const rate = (1 - inward) * coarse + inward / 32;
    current.position = clamp(current.position + (e.clientY - current.lastY) * rate, 0, Math.max(0, current.total - 1));
    current.lastY = e.clientY;
    setSelected(Math.round(current.position));
    setFine(inward > .55);
  }
  function isOpenTarget(x: number, y: number) {
    const target = document.elementFromPoint(x, y)?.closest("button[data-edge-drop-open]:enabled");
    return !!target && !!rail.current?.contains(target);
  }
  function end(e: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) {
    const current = drag.current;
    if (!current || current.id !== e.pointerId) return;
    clearDrag();
    ignoreClick.current = cancelled || current.started;
    if (!cancelled && current.started && !current.pinned && isOpenTarget(e.clientX, e.clientY)) commit();
    else if (cancelled || (current.started && !current.pinned)) dismiss(false);
    setOverOpen(false);
    setFine(false);
  }
  function changeScope(next: Scope) {
    if (scope === next) return;
    setScope(next); setSelected(next === "chapter" ? origin.current.leaf : origin.current.place.section);
  }
  if (titles.length < 2 && !hasLeafChoice) return null;

  const title = useLeaves ? titles[section] : titles[index];
  return <div className="book-edge" ref={rail} onKeyDown={e => {
    if (!mode) return;
    e.stopPropagation();
    if (mode === "held" && e.key === "Enter") { e.preventDefault(); commit(); }
    if (e.target === slider.current || e.ctrlKey || e.metaKey || e.altKey) return;
    if (["ArrowLeft", "ArrowRight", "PageUp", "PageDown", "Home", "End"].includes(e.key)) {
      e.preventDefault();
      const step = e.key.startsWith("Page") ? Math.max(1, Math.round(total / 10)) : 1;
      setSelected(e.key === "Home" ? 0 : e.key === "End" ? total - 1 :
        clamp(index + (e.key === "ArrowLeft" || e.key === "PageUp" ? -step : step), 0, total - 1));
    }
  }}>
    <button type="button" ref={handle} className="book-edge-handle" data-testid="reader-book-edge"
      aria-label="Browse book edge" aria-haspopup="dialog" aria-expanded={!!mode} aria-controls={mode ? dialogId : undefined}
      title="Browse book edge · Hold and drag to preview" onPointerDown={start} onPointerMove={move}
      onPointerUp={e => end(e, false)} onPointerCancel={e => end(e, true)} onLostPointerCapture={e => end(e, true)}
      onContextMenu={e => e.preventDefault()} onClick={e => {
        if (e.detail !== 0 && ignoreClick.current) { ignoreClick.current = false; return; }
        if (mode) dismiss(); else open("pinned");
      }}><ChevronsLeft size={14} aria-hidden="true" /></button>
    {mode && <section id={dialogId} role="dialog" aria-modal="false" aria-labelledby={headingId}
      className="book-edge-sheet" data-testid="reader-edge-preview" data-mode={mode}>
      <header className="book-edge-heading"><h2 id={headingId}>Browse book edge</h2>
        <button type="button" className="book-edge-close" aria-label="Return to reading" data-testid="reader-edge-back" onClick={() => dismiss()}><X size={16} /></button>
      </header>
      {hasLeafChoice && titles.length > 1 && <div className="book-edge-scopes" aria-label="Preview scope">
        <button type="button" aria-pressed={scope === "chapter"} onClick={() => changeScope("chapter")}>This chapter</button>
        <button type="button" aria-pressed={scope === "book"} onClick={() => changeScope("book")}>Whole book</button>
      </div>}
      <div className="book-edge-fan">
        {[index - 1, index, index + 1].map((i, slot) => {
          if (i < 0 || i >= total) return <span key={slot} className="book-edge-spacer" />;
          const leaf = cache.current.get(key(i));
          const name = useLeaves ? titles[section] : titles[i];
          const active = slot === 1;
          return <button key={slot} type="button" className="book-edge-leaf" data-slot={slot} data-testid={"reader-edge-leaf-" + i}
            aria-label={(active ? "Open " : "Preview ") + label(i)} tabIndex={-1}
            disabled={active && useLeaves && leaf?.error}
            onClick={() => { if (active) commit(i); else setSelected(i); }}>
            <span className="book-edge-paper" aria-hidden="true">
              {leaf?.image ? <img src={leaf.image} alt="" draggable={false} /> :
                leaf?.error ? <span className="book-edge-load">Preview unavailable</span> :
                !leaf ? <span className="book-edge-load">{active ? "Loading…" : ""}</span> :
                <span className="book-edge-typeset" dir="auto"><b>{name}</b>{leaf.text?.map((line, n) => <span key={n}>{line}</span>)}</span>}
            </span><span className="book-edge-leaf-label" aria-hidden="true">{i + 1}</span>
          </button>;
        })}
      </div>
      <div className="book-edge-position" aria-live={mode === "held" ? "off" : "polite"}>
        <strong>{unit} {index + 1} <span>of {total}</span></strong>
        {book.format !== "pdf" && title && <span className="book-edge-section" dir="auto">{title}</span>}
      </div>
      <div className="book-edge-controls">
        <button type="button" aria-label={"Previous " + unit.toLowerCase() + " preview"} disabled={index === 0} data-testid="reader-edge-prev"
          onClick={() => setSelected(index - 1)}><ChevronLeft size={17} /></button>
        <div className="book-edge-range" style={{ "--edge-origin": (100 * originIndex / Math.max(1, total - 1)) + "%" } as CSSProperties}>
          <i aria-hidden="true" /><input type="range" ref={slider} data-testid="reader-edge-range" aria-label="Preview location"
            min={0} max={Math.max(0, total - 1)} value={index} aria-valuetext={label(index) + " of " + total}
            onChange={e => setSelected(Number(e.target.value))} />
        </div>
        <button type="button" aria-label={"Next " + unit.toLowerCase() + " preview"} disabled={index >= total - 1} data-testid="reader-edge-next"
          onClick={() => setSelected(index + 1)}><ChevronRight size={17} /></button>
      </div>
      <div className="book-edge-actions">
        <span className="book-edge-origin"><i aria-hidden="true" /> Your place · {label(originIndex)}</span>
        <button className="book-edge-choose" type="button" data-testid="reader-edge-open" data-edge-drop-open="" data-drag-over={overOpen || undefined}
          disabled={useLeaves && cache.current.get(key(index))?.error} onClick={() => commit()}>
          {mode === "held" ? "Drop to open" : "Open " + unit.toLowerCase()} <ArrowRight size={13}/></button>
      </div>
      <p className="book-edge-hint">{mode === "held" ? (fine ? "Fine movement" : "Slide inward for finer movement") + " · Release to return" :
        "Drag the edge or use the slider to preview."}</p>
    </section>}
  </div>;
}
