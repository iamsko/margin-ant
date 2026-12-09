// The strip across the top of a space: a few priorities on the left, quick sticky notes on the right.
// It folds down to one line of chips. Everything here is a short line; there are no big notes.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as RPointerEvent } from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import { useWindowCloseSave } from "../lib/windowCloseSave";
import { makeId } from "../mods/modStore";
import {
  MAX_TEXT, addSticky, addTodo, canAddTodo, clearDone, editSticky, editTodo, isEmpty, moveSticky, removeSticky, removeTodo, setFolded, toggleTodo, toneSticky,
  type Strip, type Tone,
} from "./model";
import { loadStrip, saveStrip, savesDone } from "./storage";
import "./strip.css";

const TONE_NAME: Record<Tone, string> = { yellow: "Yellow", green: "Green", blue: "Blue", grey: "Grey" };

/** A line of text that becomes a field when clicked. Enter or leaving keeps the change; Escape drops it. */
function Inline({ value, label, className, onCommit }: { value: string; label: string; className?: string; onCommit: (text: string) => void }) {
  const [editing, setEditing] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!editing || !field.current) return;
    const f = field.current;
    f.focus();
    f.setSelectionRange(f.value.length, f.value.length);
    f.style.height = "auto";
    f.style.height = `${f.scrollHeight}px`;
  }, [editing]);
  if (!editing) return <button type="button" className={`ss-text ${className ?? ""}`} title="Click to edit" onClick={() => setEditing(true)}>{value}</button>;
  const done = (keep: boolean) => { setEditing(false); if (keep && field.current && field.current.value !== value) onCommit(field.current.value); };
  return (
    <textarea ref={field} className={`ss-field ${className ?? ""}`} defaultValue={value} aria-label={label} maxLength={MAX_TEXT} rows={1} spellCheck={false}
      onInput={e => { const t = e.currentTarget; t.style.height = "auto"; t.style.height = `${t.scrollHeight}px`; }}
      onBlur={() => done(true)}
      onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); done(true); } if (e.key === "Escape") { e.preventDefault(); done(false); } }} />
  );
}

/** The field for a new sticky note. It reports once: Enter or leaving keeps the words, Escape drops them. */
function Draft({ onDone }: { onDone: (text: string) => void }) {
  const finished = useRef(false);
  const end = (text: string) => { if (finished.current) return; finished.current = true; onDone(text); };
  return (
    <textarea className="ss-field" autoFocus rows={2} maxLength={MAX_TEXT} placeholder="Jot it down" aria-label="New sticky note" spellCheck={false}
      onBlur={e => end(e.currentTarget.value)}
      onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); end(e.currentTarget.value); } if (e.key === "Escape") { e.preventDefault(); end(""); } }} />
  );
}

export function SpaceStrip({ spaceId, from }: { spaceId: string; /** The grid column the strip starts in. */ from: number }) {
  const [strip, setStrip] = useState<Strip | null>(null);
  const [writing, setWriting] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const cur = useRef<Strip | null>(null);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const press = useRef<{ id: string; x: number; y: number; moved: boolean } | null>(null);
  const justDragged = useRef(false);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!dirty.current || !cur.current) return true;
    dirty.current = false;
    try { await saveStrip(spaceId, cur.current); return true; } catch { dirty.current = true; return false; }
  }, [spaceId]);

  // Another space: save this one, then open that one.
  useEffect(() => {
    let live = true;
    cur.current = null; setStrip(null); setWriting(false);
    void loadStrip(spaceId).then(s => { if (live) { cur.current = s; setStrip(s); } });
    return () => { live = false; void flush(); };
  }, [spaceId, flush]);
  // Closing the window waits for this save and for any save a moment ago from a space just left.
  useWindowCloseSave(async () => { const ok = await flush(); await savesDone(); return ok; });

  const change = (f: (s: Strip) => Strip) => {
    const s = cur.current;
    if (!s) return;
    const next = f(s);
    if (next === s) return;
    cur.current = next; setStrip(next); dirty.current = true;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 400);
  };

  if (!strip) return <section className="space-strip" style={{ ["--ss-from" as string]: from }} aria-label="Top of mind" aria-busy="true" />;

  const pending = strip.todos.filter(t => !t.done), done = strip.todos.length - pending.length;
  // Reordering uses the pointer, not HTML5 drag and drop (the desktop window swallows those). A press that moves a little is a drag;
  // a press that stays put is a click. Alt with the arrow keys moves a focused note too.
  const overAt = (e: RPointerEvent) => document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-sid]")?.dataset.sid ?? null;
  const down = (e: RPointerEvent, id: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button.ss-x, button.ss-tone, textarea")) return;
    press.current = { id, x: e.clientX, y: e.clientY, moved: false };
  };
  const move = (e: RPointerEvent) => {
    const p = press.current;
    if (!p) return;
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return;
    if (!p.moved) { p.moved = true; setDragId(p.id); e.currentTarget.setPointerCapture(e.pointerId); }
    setOverId(overAt(e));
  };
  const up = (e: RPointerEvent) => {
    const p = press.current;
    press.current = null;
    if (!p?.moved) return;
    justDragged.current = true;
    window.setTimeout(() => { justDragged.current = false; }, 0);
    const target = overAt(e);
    if (target && target !== p.id) change(st => moveSticky(st, p.id, target));
    setDragId(null); setOverId(null);
  };
  const shift = (e: KeyboardEvent, id: string) => {
    if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    const list = cur.current?.stickies ?? [], at = list.findIndex(x => x.id === id), to = list[at + (e.key === "ArrowRight" ? 1 : -1)];
    if (to) change(st => moveSticky(st, id, to.id));
  };

  return (
    <section className="space-strip" data-folded={strip.folded || undefined} style={{ ["--ss-from" as string]: from }} aria-label="Top of mind">
      <header className="ss-head">
        <button type="button" className="ss-fold" aria-expanded={!strip.folded} onClick={() => change(s => setFolded(s, !s.folded))} title={strip.folded ? "Open the strip" : "Fold the strip"}>
          <ChevronDown size={14} strokeWidth={1.8} aria-hidden="true" /><span>Top of mind</span>
        </button>
        {strip.folded && (
          <div className="ss-chips" onClick={() => change(s => setFolded(s, false))}>
            {isEmpty(strip) && <span className="ss-chip is-quiet">Nothing here yet</span>}
            {pending.map(t => <span key={t.id} className="ss-chip"><i className="ss-ring" aria-hidden="true" />{t.text}</span>)}
            {strip.stickies.map(s => <span key={s.id} className={`ss-chip tone-${s.tone}`}><i className="ss-dot" aria-hidden="true" />{s.text}</span>)}
          </div>
        )}
      </header>

      {!strip.folded && (
        <div className="ss-body">
          <div className="ss-todos">
            <p className="ss-label">Top three</p>
            <ul className="ss-list">
              {strip.todos.map(t => (
                <li key={t.id} className="ss-todo" data-done={t.done || undefined}>
                  <label className="ss-check" title={t.done ? "Mark as not done" : "Mark as done"}>
                    <input type="checkbox" checked={t.done} onChange={() => change(s => toggleTodo(s, t.id))} aria-label={`Done: ${t.text}`} />
                    <span className="ss-box" aria-hidden="true" />
                  </label>
                  <Inline value={t.text} label="Priority" onCommit={text => change(s => editTodo(s, t.id, text))} />
                  <button type="button" className="ss-x" aria-label={`Remove ${t.text}`} onClick={() => change(s => removeTodo(s, t.id))}><X size={13} strokeWidth={1.8} /></button>
                </li>
              ))}
            </ul>
            {canAddTodo(strip)
              ? <input className="ss-add" placeholder="Add a priority" aria-label="Add a priority" maxLength={MAX_TEXT} autoComplete="off" spellCheck={false}
                  onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { const t = e.currentTarget; change(s => addTodo(s, t.value, makeId())); t.value = ""; } }}
                  onBlur={e => { const t = e.currentTarget; if (t.value.trim()) { change(s => addTodo(s, t.value, makeId())); t.value = ""; } }} />
              : <p className="ss-note-line">Three is plenty. Clear a done one to add another.</p>}
            {done > 0 && <button type="button" className="ss-clear" onClick={() => change(clearDone)}>Clear done</button>}
          </div>

          <ul className="ss-grid" aria-label="Sticky notes">
            {strip.stickies.map(s => (
              <li key={s.id} className={`ss-sticky tone-${s.tone}${dragId === s.id ? " is-dragging" : ""}${overId === s.id && dragId !== s.id ? " is-over" : ""}`}
                data-sid={s.id} onPointerDown={e => down(e, s.id)} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { press.current = null; setDragId(null); setOverId(null); }}
                onClickCapture={e => { if (justDragged.current) { e.preventDefault(); e.stopPropagation(); } }} onKeyDown={e => shift(e, s.id)}>
                <Inline value={s.text} label="Sticky note" onCommit={text => change(st => editSticky(st, s.id, text))} />
                <span className="ss-tools">
                  <button type="button" className="ss-tone" aria-label={`Colour: ${TONE_NAME[s.tone]}. Click for the next colour`} title="Change colour" onClick={() => change(st => toneSticky(st, s.id))}><i aria-hidden="true" /></button>
                  <button type="button" className="ss-x" aria-label="Remove note" onClick={() => change(st => removeSticky(st, s.id))}><X size={13} strokeWidth={1.8} /></button>
                </span>
              </li>
            ))}
            {writing
              ? <li className="ss-sticky ss-draft"><Draft onDone={text => { if (text) change(st => addSticky(st, text, makeId())); setWriting(false); }} /></li>
              : <li className="ss-sticky-slot"><button type="button" className="ss-new" onClick={() => setWriting(true)} aria-label="New sticky note"><Plus size={15} strokeWidth={1.8} aria-hidden="true" /><span>Note</span></button></li>}
          </ul>
        </div>
      )}
    </section>
  );
}
