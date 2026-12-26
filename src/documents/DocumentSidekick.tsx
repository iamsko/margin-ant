import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { DocumentBridge } from "./documentBridge";
import type { DocumentStatus } from "./sidekickModel";
import { DocumentAsk } from "./DocumentAsk";
import { DocumentBoard } from "./DocumentBoard";
import "../sidekick/sidekick.css";
import "./documentSidekick.css";

const ReadingRoom = lazy(() => import("../reading/ReadingRoom").then(m => ({ default: m.ReadingRoom })));
const WIDTH = "marginant.documents.sidekick.width";
const tabs = ["ask", "board", "books"] as const;

export default function DocumentSidekick({ bridge, close }: { bridge: DocumentBridge; close: () => void }) {
  const [tab, setTab] = useState(bridge.tab);
  const [books, setBooks] = useState(tab === "books");
  const [incoming, setIncoming] = useState<{ title: string; text: string } | null>(null);
  const [clip, setClip] = useState<{ id: string; text: string } | null>(null);
  const [file, setFile] = useState<DocumentStatus>();
  const [error, setError] = useState("");
  const [width, setWidth] = useState(() => {
    try { return Number(localStorage.getItem(WIDTH)) || 390; } catch { return 390; }
  });
  const [available, setAvailable] = useState(0);
  const aside = useRef<HTMLElement>(null);
  const drag = useRef<{ start: number; width: number } | null>(null);
  const overlay = available < 820;
  const max = Math.max(320, Math.min(760, available - 440));
  const actual = overlay ? Math.min(available, 425) : Math.min(max, Math.max(320, tab === "books" ? Math.max(570, width) : width));

  useLayoutEffect(() => {
    const root = aside.current!.parentElement!;
    const measure = () => setAvailable(root.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try { localStorage.setItem(WIDTH, String(width)); } catch { /* session only */ }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [width]);

  // Only poll metadata. Reading text happens on a user action, and only for
  // the specific document that is still shown in this Sidekick.
  useEffect(() => {
    let live = true, timer = 0;
    const refresh = async () => {
      if (!live) return;
      try {
        if (document.visibilityState === "visible" && aside.current?.getClientRects().length) {
          const next = await bridge.status();
          if (!live) return;
          setFile(old => old && old.docId === next.docId && old.title === next.title &&
            old.page === next.page && old.pages === next.pages ? old : next);
          setError("");
        }
      } catch (e) {
        if (!live) return;
        setFile(undefined);
        setError(e instanceof Error ? e.message : String(e));
      }
      if (live) timer = window.setTimeout(refresh, 650);
    };
    void refresh();
    return () => { live = false; window.clearTimeout(timer); };
  }, [bridge]);

  const pick = (next: typeof tab) => {
    bridge.tab = next;
    setTab(next);
    if (next === "books") setBooks(true);
  };
  const receive = useCallback((next: { title: string; text: string }) => {
    setIncoming(next);
    bridge.tab = "board";
    setTab("board");
  }, [bridge]);
  const consumed = useCallback(() => setIncoming(null), []);
  const clearClip = useCallback(() => setClip(null), []);
  const id = file?.docId || "";
  return <>
    {overlay && <button type="button" tabIndex={-1} className="doc-sidekick-backdrop" aria-label="Return to document" onClick={close} />}
    <aside className="sidekick doc-sidekick" data-overlay={overlay || undefined} ref={aside} aria-label="Sidekick"
      style={{ width: actual }} onKeyDown={e => {
        if (e.key === "Escape" && !e.defaultPrevented && !e.nativeEvent.isComposing &&
            !(e.target as HTMLElement).closest("[role=dialog],textarea,input,[contenteditable=true]")) {
          e.preventDefault(); e.stopPropagation(); close();
        }
      }}>
      {!overlay && <div className="sidekick-divider" role="separator" aria-label="Resize Sidekick" tabIndex={0}
        aria-orientation="vertical" aria-valuenow={Math.round(actual)} aria-valuemin={320} aria-valuemax={max}
        onPointerDown={e => {
          if (e.button !== 0) return;
          e.preventDefault();
          drag.current = { start: e.clientX, width: actual };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={e => {
          if (drag.current) setWidth(Math.min(max, Math.max(320, drag.current.width + drag.current.start - e.clientX)));
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onDoubleClick={() => setWidth(390)}
        onKeyDown={e => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault(); setWidth(Math.min(max, Math.max(320, actual + (e.key === "ArrowLeft" ? 20 : -20))));
        }}><i /></div>}
      <header className="sidekick-head">
        <strong>Sidekick</strong>
        <div className="sidekick-tabs" role="tablist" aria-label="Sidekick view">
          {tabs.map(name => <button type="button" role="tab" key={name} aria-selected={tab === name}
            data-testid={`sidekick-tab-${name}`} onClick={() => pick(name)}>
            {name === "ask" ? "Ask" : name === "board" ? "Board" : "Books"}
          </button>)}
        </div>
        <button type="button" className="sidekick-close" aria-label="Close Sidekick" title="Close Sidekick" onClick={close}><X size={16} /></button>
      </header>
      <div className="doc-ask-wrap" hidden={tab !== "ask"}>
        {file?.docId
          ? <DocumentAsk key={id} bridge={bridge} file={file} incoming={clip?.id === id ? clip.text : ""} consumed={clearClip} />
          : <p className="doc-no-file" role="status">{error || (!file ? "Connecting to editor…" :
            bridge.kind === "pdf" ? "Open or create a PDF to work with Sidekick." : "Open a document to work with Sidekick.")}</p>}
      </div>
      {tab === "board" && <DocumentBoard kind={bridge.kind} read={() => bridge.read(id, file?.page)}
        onAsk={text => { setClip({ id, text }); pick("ask"); }} incoming={incoming} onConsumed={consumed} />}
      {books && <div className="sidekick-books" hidden={tab !== "books"}>
        <Suspense fallback={null}><ReadingRoom active={tab === "books"} onExcerpt={receive} /></Suspense>
      </div>}
    </aside>
  </>;
}
