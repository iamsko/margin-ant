// The Sidekick panel beside a note. Select words in the note, press on them and drag them across:
// they land as a cut-out excerpt. Excerpted words stay highlighted in the note, and a selected
// excerpt draws a line back to where it came from, across the divider.
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { X } from "lucide-react";
import { captureSelection, noteEditor, onSelection, type Clip } from "./clip";
import { locatePassage } from "./findInNote";
import { curve, emptySidekick, readSidekick, type Item, type SidekickDoc, type Tone } from "./sidekickModel";
import { Workspace, type WorkspaceApi } from "./Workspace";
import { AskPane } from "./AskPane";
import { requestOpenBook } from "../agent/liveContext";
import type { NoteSummary } from "../types";
import type { Action } from "../agent/assist";
import "./sidekick.css";

// The shelf loads only when the Books tab is first opened.
const ReadingRoom = lazy(() => import("../reading/ReadingRoom").then(m => ({ default: m.ReadingRoom })));

/** Sent by the note's right-click menu with the selected words. */
export const SIDEKICK_OPEN = "marginant:sidekick-open";
const SAVE_DELAY = 400;

async function load(noteId: string): Promise<SidekickDoc> {
  try {
    const raw = isTauri() ? await invoke<unknown>("get_sidekick", { noteId })
      : JSON.parse(localStorage.getItem(`marginant.sidekick.${noteId}`) ?? "null");
    return readSidekick(raw);
  } catch { return emptySidekick(); }
}
async function store(noteId: string, document: SidekickDoc) {
  if (isTauri()) await invoke("save_sidekick", { noteId, document });
  else localStorage.setItem(`marginant.sidekick.${noteId}`, JSON.stringify(document));
}

type Registry = { set: (name: string, h: unknown) => void; delete: (name: string) => void };
const highlights = () => (CSS as unknown as { highlights?: Registry }).highlights;
const Highlight = () => (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
const TONE_NAMES: Tone[] = ["amber", "rose", "cyan", "violet", "green"];

export function SidekickPane({ noteId, noteTitle, onClose, onFind, incoming, onIncomingDone, width, onWidth, getMarkdown, setMarkdown, allNotes, folders, onOpenNote, onCreateNote, onAction }: {
  noteId: string; noteTitle: string; onClose: () => void;
  /** Show an excerpt's words in the note (opening that note first if needed). */
  onFind: (item: Item) => void;
  incoming?: Clip | null; onIncomingDone?: () => void;
  width: number; onWidth: (width: number) => void;
  /** The open note as Markdown, and a way to replace it (for the AI tab). */
  getMarkdown: () => string | null; setMarkdown: (md: string) => void;
  /** Every note, so the AI can be allowed to read them and point to them. */
  allNotes: NoteSummary[]; folders: { name: string; space: string }[]; onOpenNote: (id: string) => void; onCreateNote: (title: string, md: string) => Promise<void>;
  onAction: (action: Action) => Promise<void>;
}) {
  type Tab = "board" | "ask" | "books";
  const [tab, setTab] = useState<Tab>(() => { try { const t = localStorage.getItem("marginant.sidekick.tab"); return t === "ask" || t === "books" ? t : "board"; } catch { return "board"; } });
  // The reader stays open behind the other tabs once it has been used, so the AI can still see the page.
  const [booksUsed, setBooksUsed] = useState(tab === "books");
  const pickTab = (t: Tab) => {
    setTab(t);
    if (t === "books") { setBooksUsed(true); if (width < 640) onWidth(Math.min(640, Math.max(360, window.innerWidth * 0.7))); }
    try { localStorage.setItem("marginant.sidekick.tab", t); } catch { /* not saved */ }
  };
  useEffect(() => { if (!noteId && tab === "board") setTab("ask"); }, [noteId, tab]);
  const [doc, setDoc] = useState<SidekickDoc | null>(null);
  const pending = useRef<{ id: string; doc: SidekickDoc } | null>(null);
  const timer = useRef(0);
  const api = useRef<WorkspaceApi | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);

  // The lamp's pull chain hangs from the window's top-right corner, right over this pane's tabs. While the
  // pane is open, pull-chain.css slides the chain left of it, using the pane's measured width.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const html = document.documentElement;
    const set = () => html.style.setProperty("--sidekick-w", `${Math.round(el.getBoundingClientRect().width)}px`);
    set();
    html.classList.add("has-sidekick");
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => { ro.disconnect(); html.classList.remove("has-sidekick"); html.style.removeProperty("--sidekick-w"); };
  }, []);
  const [drag, setDrag] = useState<{ clip: Clip; x: number; y: number; over: boolean } | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    const p = pending.current;
    pending.current = null;
    if (p) await store(p.id, p.doc).catch(() => { pending.current ??= p; });
  }, []);

  useEffect(() => {
    let live = true;
    setDoc(null); setChosen(null);
    // With no note open there is no board to show, but the Ask and Books tabs still work.
    if (!noteId) return () => { live = false; };
    void load(noteId).then(d => { if (live) setDoc(d); });
    return () => { live = false; void flush(); };
  }, [noteId, flush]);

  const change = useCallback((next: SidekickDoc) => {
    setDoc(next);
    pending.current = { id: noteId, doc: next };
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), SAVE_DELAY);
  }, [noteId, flush]);

  const addExcerpt = useCallback((clip: Clip, at?: { x: number; y: number }) => {
    if (!doc || !api.current) return;
    const p = at ? api.current.toBoard(at) : api.current.centre();
    const offset = at ? 0 : (doc.items.filter(i => i.kind === "excerpt").length % 6) * 20;
    const w = Math.min(280, clip.width);
    change({ ...doc, items: [...doc.items, {
      id: crypto.randomUUID(), kind: "excerpt", x: Math.round(at ? p.x - 20 : p.x - w / 2 + offset), y: Math.round(at ? p.y - 14 : p.y - 40 + offset),
      w, text: clip.text, html: clip.html, tone: "amber", source: { noteId, title: noteTitle },
    }] });
  }, [doc, change, noteId, noteTitle]);

  useEffect(() => {
    if (!incoming || !doc) return;
    const t = window.setTimeout(() => { addExcerpt(incoming); onIncomingDone?.(); }, 60);
    return () => window.clearTimeout(t);
  }, [incoming, doc, addExcerpt, onIncomingDone]);

  // Press on selected words and drag them across. A plain click still just places the cursor.
  useEffect(() => {
    const inside = (x: number, y: number) => { const r = board.current?.getBoundingClientRect(); return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
    const down = (e: MouseEvent) => {
      if (e.button !== 0 || e.shiftKey || e.detail > 1) return;
      const editor = noteEditor();
      if (!editor || !editor.contains(e.target as Node) || !onSelection(e.clientX, e.clientY)) return;
      const clip = captureSelection();
      if (!clip) return;
      e.preventDefault(); e.stopPropagation();
      const x0 = e.clientX, y0 = e.clientY;
      let moved = false;
      const move = (ev: MouseEvent) => {
        if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        moved = true;
        setDrag({ clip, x: ev.clientX, y: ev.clientY, over: inside(ev.clientX, ev.clientY) });
      };
      const up = (ev: MouseEvent) => {
        window.removeEventListener("mousemove", move); window.removeEventListener("mouseup", up, true);
        setDrag(null);
        if (!moved) {
          const spot = document.caretRangeFromPoint?.(ev.clientX, ev.clientY);
          const sel = window.getSelection();
          if (spot && sel) { sel.removeAllRanges(); sel.addRange(spot); }
          return;
        }
        if (inside(ev.clientX, ev.clientY)) { addExcerpt(clip, { x: ev.clientX, y: ev.clientY }); window.getSelection()?.removeAllRanges(); }
      };
      window.addEventListener("mousemove", move); window.addEventListener("mouseup", up, true);
    };
    const hover = (e: MouseEvent) => {
      const editor = noteEditor();
      if (editor) editor.classList.toggle("sidekick-can-grab", editor.contains(e.target as Node) && onSelection(e.clientX, e.clientY));
    };
    document.addEventListener("mousedown", down, true);
    document.addEventListener("mousemove", hover);
    return () => {
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("mousemove", hover);
      noteEditor()?.classList.remove("sidekick-can-grab");
    };
  }, [addExcerpt]);

  // Excerpted words stay marked in the note, in the excerpt's colour.
  useEffect(() => {
    const reg = highlights(), H = Highlight();
    if (!reg || !H || !doc) return;
    let t = 0;
    const paint = () => {
      for (const tone of TONE_NAMES) {
        const ranges = doc.items.filter(i => i.kind === "excerpt" && i.tone === tone && (!i.source || i.source.noteId === noteId))
          .map(i => locatePassage(i.text)).filter((r): r is Range => !!r);
        if (ranges.length) reg.set(`sidekick-${tone}`, new H(...ranges)); else reg.delete(`sidekick-${tone}`);
      }
    };
    paint();
    const editor = noteEditor();
    const watch = new MutationObserver(() => { window.clearTimeout(t); t = window.setTimeout(paint, 300); });
    if (editor) watch.observe(editor, { subtree: true, characterData: true, childList: true });
    return () => { window.clearTimeout(t); watch.disconnect(); for (const tone of TONE_NAMES) reg.delete(`sidekick-${tone}`); };
  }, [doc, noteId]);

  // A selected excerpt draws a line back to its words in the note, across the divider.
  const [line, setLine] = useState<{ d: string; a: { x: number; y: number }; b: { x: number; y: number }; tone: Tone } | null>(null);
  useEffect(() => {
    const item = doc?.items.find(i => i.id === chosen);
    if (!item || item.kind !== "excerpt" || (item.source && item.source.noteId !== noteId)) { setLine(null); return; }
    let frame = 0, range = locatePassage(item.text), last = "";
    let tick = 0;
    const draw = () => {
      if (++tick % 30 === 0) range = locatePassage(item.text);
      const box = api.current?.screenBox(item.id);
      const editor = noteEditor()?.closest<HTMLElement>(".editor-scroll, .folio-prose") ?? noteEditor();
      if (range && box && editor) {
        const rects = Array.from(range.getClientRects());
        const r = rects[rects.length - 1] ?? range.getBoundingClientRect();
        const view = editor.getBoundingClientRect();
        const a = { x: Math.min(r.right + 4, view.right - 6), y: Math.min(Math.max(r.top + r.height / 2, view.top + 8), view.bottom - 8) };
        const b = { x: box.left - 9, y: box.top + 20 };
        const key = `${a.x|0},${a.y|0},${b.x|0},${b.y|0}`;
        if (key !== last) { last = key; setLine({ d: curve(a, b), a, b, tone: item.tone }); }
      } else if (last) { last = ""; setLine(null); }
      frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [chosen, doc, noteId]);

  const excerpts = doc?.items.filter(i => i.kind === "excerpt").length ?? 0;

  return (
    <aside className="sidekick" aria-label="Sidekick" style={{ width }} ref={root}>
      <div className="sidekick-divider" role="separator" aria-orientation="vertical" aria-label="Resize Sidekick" title="Drag to resize"
        onPointerDown={e => {
          if (e.button !== 0) return;
          e.preventDefault();
          const x0 = e.clientX, w0 = width;
          const move = (ev: PointerEvent) => onWidth(Math.min(Math.max(320, w0 - (ev.clientX - x0)), Math.max(360, window.innerWidth * 0.7)));
          const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
          window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
        }}><i /></div>
      <header className="sidekick-head">
        <strong>Sidekick</strong>
        <div className="sidekick-tabs" role="tablist" aria-label="Sidekick view">
          <button type="button" role="tab" aria-selected={tab === "board"} onClick={() => pickTab("board")}>Board</button>
          <button type="button" role="tab" aria-selected={tab === "ask"} onClick={() => pickTab("ask")} data-testid="sidekick-tab-ask">Ask</button>
          <button type="button" role="tab" aria-selected={tab === "books"} onClick={() => pickTab("books")} data-testid="sidekick-tab-books">Books</button>
        </div>
        <span>{tab === "ask" ? "Chat about what you are reading" : tab === "books" ? "Read here, highlight to the board" : excerpts ? `${excerpts} excerpt${excerpts === 1 ? "" : "s"}` : "Drag selected words here"}</span>
        <button type="button" className="sidekick-close" aria-label="Close Sidekick" title="Close Sidekick" onClick={onClose}><X size={15} /></button>
      </header>
      <div className="sidekick-board" ref={board} data-drop={drag?.over || undefined} hidden={tab !== "board"}>
        {doc ? <Workspace key={noteId} doc={doc} onChange={change} apiRef={api} onFind={onFind} onSelectItem={setChosen} />
          : <p className="sidekick-loading">{noteId ? "Opening…" : "Open a note to use its board. Ask and Books work without one."}</p>}
      </div>
      {booksUsed && <div className="sidekick-books" hidden={tab !== "books"}><Suspense fallback={null}><ReadingRoom active={tab === "books"} /></Suspense></div>}
      {tab === "ask" && <AskPane noteId={noteId} noteTitle={noteTitle} getMarkdown={getMarkdown} setMarkdown={setMarkdown}
        allNotes={allNotes} folders={folders} onOpenNote={onOpenNote} onCreateNote={onCreateNote} onAction={onAction}
        onOpenBook={(id) => { pickTab("books"); requestOpenBook(id); }} />}
      {drag && (
        <div className="sidekick-ghost" data-over={drag.over || undefined} style={{ left: drag.x, top: drag.y, width: Math.min(280, drag.clip.width) }}>
          <div className="sk-clip folio-prose"><div className="ProseMirror" dangerouslySetInnerHTML={{ __html: drag.clip.html }} /></div>
        </div>
      )}
      {line && (
        <svg className="sidekick-trace" aria-hidden="true" data-tone={line.tone}>
          <path d={line.d} />
          <circle cx={line.a.x} cy={line.a.y} r={4.5} /><circle cx={line.b.x} cy={line.b.y} r={4.5} />
        </svg>
      )}
    </aside>
  );
}
