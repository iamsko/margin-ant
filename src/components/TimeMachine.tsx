// The time machine: drag along the life of a note and watch it change, from its first saved version until now.
// The page shown here is a copy to look at. Nothing in the note changes unless a version is brought back.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { EditorContent, useEditor, type Extensions } from "@tiptap/react";
import { Pause, Play, RotateCcw, X } from "lucide-react";
import type { NoteRevisionSummary } from "../types";
import { getNoteRevision } from "../lib/api";
import { addedRanges, dayMarks, timeLabel } from "../lib/timeMachine";
import { ShowAdded, showAdded } from "../extensions/ShowAdded";
import "../styles/time-machine.css";

export interface TimeMachineProps {
  items: NoteRevisionSummary[];
  loading: boolean;
  onClose: () => void;
  onRestore: (revision: NoteRevisionSummary) => void;
}
interface Page { title: string; content: Record<string, unknown> | string }

const asContent = (json: string, html: string): Page["content"] => {
  try { const doc = JSON.parse(json || "null"); if (doc && typeof doc === "object") return doc; } catch { /* the HTML will do */ }
  return html;
};

export function TimeMachine({ items, loading, onClose, onRestore, now, makeExtensions }: TimeMachineProps & {
  /** The note as it is, for the last stop on the line. */
  now: Page & { words: number };
  makeExtensions: () => Extensions;
}) {
  // Oldest first, and the note of today at the end.
  const stops = useMemo(() => [...items].reverse(), [items]);
  const last = stops.length;
  const [at, setAt] = useState(last);
  const [playing, setPlaying] = useState(false);
  const [title, setTitle] = useState(now.title);
  const [failed, setFailed] = useState(false);
  const pages = useRef(new Map<string, Promise<Page>>());
  const scroll = useRef<HTMLDivElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const extensions = useMemo(() => [...makeExtensions(), ShowAdded], [makeExtensions]);
  const editor = useEditor({ extensions, content: now.content, editable: false, enableInputRules: false, enablePasteRules: false });

  useEffect(() => { setAt(last); }, [last]);
  useEffect(() => { slider.current?.focus({ preventScroll: true }); }, [loading]);

  const page = useCallback((index: number): Promise<Page> => {
    const stop = stops[index];
    if (!stop) return Promise.resolve(now);
    let found = pages.current.get(stop.id);
    if (!found) {
      found = getNoteRevision(stop.note_id, stop.id).then((r) => ({ title: r.title, content: asContent(r.content_json, r.content_html) }));
      found.catch(() => pages.current.delete(stop.id));
      pages.current.set(stop.id, found);
    }
    return found;
  }, [stops, now]);

  // Show the stop under the handle. If the handle has moved on before it arrived, it is skipped.
  useEffect(() => {
    if (!editor || loading) return;
    let gone = false;
    void Promise.all([page(at), at > 0 ? page(at - 1) : null]).then(([here, before]) => {
      if (gone || editor.isDestroyed) return;
      setFailed(false);
      setTitle(here.title);
      const old = before ? editor.schema.nodeFromJSON(read(before.content)) : null;
      editor.commands.setContent(here.content, false);
      const added = old ? addedRanges(old, editor.state.doc) : [];
      showAdded(editor.view, added);
      // While it plays, keep what is new in view.
      if (added.length && playing) editor.view.domAtPos(added[0][0]).node.parentElement?.scrollIntoView({ block: "center", behavior: "smooth" });
    }).catch(() => { if (!gone) setFailed(true); });
    const read = (content: Page["content"]) => {
      if (typeof content !== "string") return content;
      const held = editor.getJSON();
      editor.commands.setContent(content, false);
      const json = editor.getJSON();
      editor.commands.setContent(held, false);
      return json;
    };
    // The next few are fetched ahead, so dragging stays smooth.
    for (const next of [at + 1, at - 2, at + 2]) if (next >= 0 && next < last) void page(next).catch(() => {});
    return () => { gone = true; };
  }, [at, editor, loading, page, last, playing]);

  useEffect(() => {
    if (!playing) return;
    if (at >= last) { setPlaying(false); return; }
    const timer = window.setTimeout(() => setAt((i) => Math.min(last, i + 1)), Math.max(260, Math.min(900, 9000 / Math.max(1, last))));
    return () => window.clearTimeout(timer);
  }, [playing, at, last]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
      else if (e.key === " " && !(e.target as Element).closest?.("button")) { e.preventDefault(); play(); }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  const play = () => { if (!last) return; if (!playing && at >= last) setAt(0); setPlaying((p) => !p); };

  const stop = stops[at];
  const words = stop ? stop.word_count : now.words;
  const before = at > 0 ? stops[at - 1].word_count : words;
  const change = words - before;
  const label = stop ? timeLabel(stop.created_at) : { day: "Now", time: "The note as it is" };
  const days = useMemo(() => dayMarks(stops.map((s) => s.created_at)), [stops]);

  return (
    <section className="tm" aria-label="Time machine" data-now={!stop || undefined} data-testid="time-machine">
      <header className="tm-head">
        <div className="tm-when" aria-live="polite">
          <strong>{label.day}</strong><span>{label.time}</span>
          {last ? <span className="tm-words">{words} {words === 1 ? "word" : "words"}{change ? <b data-less={change < 0 || undefined}>{change > 0 ? `+${change}` : `−${-change}`}</b> : null}</span> : null}
        </div>
        <button type="button" className="tm-back" disabled={!stop} onClick={() => stop && onRestore(stop)} data-testid="tm-restore"><RotateCcw size={15} />Bring this back</button>
        <button type="button" className="tm-close" onClick={onClose} aria-label="Close the time machine" title="Close (Esc)" data-testid="tm-close"><X size={17} /></button>
      </header>
      {loading ? <p className="tm-empty">Opening the past…</p> : !last ? (
        <p className="tm-empty">This note has no past yet. Keep writing, and a version is saved every few minutes.</p>
      ) : (
        <div className="tm-track">
          <button type="button" className="tm-play" onClick={play} aria-label={playing ? "Pause" : "Play from the start"} title={playing ? "Pause (Space)" : "Watch it grow (Space)"} data-testid="tm-play">{playing ? <Pause size={16} /> : <Play size={16} />}</button>
          <div className="tm-line" style={{ "--at": at / last } as CSSProperties}>
            <div className="tm-ticks" aria-hidden="true">{days.map((d) => <i key={d.index} style={{ left: `${(d.index / last) * 100}%` }}>{d.show ? <span>{d.name}</span> : null}</i>)}</div>
            <input ref={slider} type="range" min={0} max={last} step={1} value={at} aria-label="Version" aria-valuetext={`${label.day}, ${label.time}`} onChange={(e) => { setPlaying(false); setAt(Number(e.target.value)); }} data-testid="tm-slider" />
          </div>
          <button type="button" className="tm-now" aria-pressed={at === last} onClick={() => { setPlaying(false); setAt(last); }}>Now</button>
        </div>
      )}
      <div className="tm-page scroller" ref={scroll}>
        <div className="editor-document">
          <h1 className="tm-title" dir="auto">{title || "Untitled Note"}</h1>
          {failed ? <p className="tm-empty" role="alert">This version could not be opened.</p> : null}
          <div className="folio-prose" inert><EditorContent editor={editor} /></div>
        </div>
      </div>
    </section>
  );
}
