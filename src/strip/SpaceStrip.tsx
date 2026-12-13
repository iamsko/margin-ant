// The strip across the top of a space: a row of paper sticky notes, then a little pad of blank stickies to
// peel the next one from. (Older strips may still hold priorities in their data; they are kept but not shown.)
import {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent, type PointerEvent as RPointerEvent, type WheelEvent as RWheelEvent,
} from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import { useWindowCloseSave } from "../lib/windowCloseSave";
import { makeId } from "../mods/modStore";
import {
  MAX_STICKIES, MAX_TEXT, TONES, addSticky, editSticky, moveSticky,
  nextTone, removeSticky, setFolded, tiltFor, toneSticky,
  type Strip, type Tone,
} from "./model";
import { loadStrip, saveStrip, savesDone } from "./storage";
import "./strip.css";

const TONE_NAME: Record<Tone, string> = { yellow: "Yellow", green: "Green", blue: "Blue", grey: "Paper", pink: "Pink" };
/** How long a removed note takes to crumple away, in ms. Matches strip.css. */
const LEAVE_MS = 160;

const firstWords = (text: string, n = 3) => {
  const words = text.split(" ");
  return words.length > n ? `${words.slice(0, n).join(" ")}…` : text;
};

/** Text that becomes a field when clicked. Enter or leaving keeps the change; Escape drops it. */
function Inline({ value, label, className, multiline, onCommit }: {
  value: string; label: string; className?: string; multiline?: boolean; onCommit: (text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!editing || !field.current) return;
    const f = field.current;
    f.focus();
    f.setSelectionRange(f.value.length, f.value.length);
  }, [editing]);
  if (!editing) {
    return (
      <button type="button" className={`ss-text ${className ?? ""}`} title="Click to edit" onClick={() => setEditing(true)}>
        <span className="ss-words">{value}</span>
      </button>
    );
  }
  const done = (keep: boolean) => { setEditing(false); if (keep && field.current && field.current.value !== value) onCommit(field.current.value); };
  return (
    <textarea ref={field} className={`ss-field ${className ?? ""}`} defaultValue={value} aria-label={label} maxLength={MAX_TEXT}
      rows={multiline ? 4 : 1} spellCheck={false}
      onBlur={() => done(true)}
      onKeyDown={(e: KeyboardEvent<HTMLTextAreaElement>) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); done(true); }
        if (e.key === "Escape") { e.preventDefault(); done(false); }
      }} />
  );
}

/** The field on a freshly peeled note. It reports once: Enter or leaving keeps the words, Escape drops them. */
function Draft({ onDone }: { onDone: (text: string) => void }) {
  const finished = useRef(false);
  const end = (text: string) => { if (finished.current) return; finished.current = true; onDone(text); };
  return (
    <textarea className="ss-field" autoFocus rows={4} maxLength={MAX_TEXT} placeholder="Jot it down…" aria-label="New sticky note" spellCheck={false}
      onBlur={e => end(e.currentTarget.value)}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); end(e.currentTarget.value); }
        if (e.key === "Escape") { e.preventDefault(); end(""); }
      }} />
  );
}

/** The small row of paper colours that shows on a note while it is hovered or focused. */
function ToneDots({ tone, onPick }: { tone: Tone; onPick: (t: Tone) => void }) {
  return (
    <span className="ss-dots" role="radiogroup" aria-label="Note colour">
      {TONES.map(t => (
        <button key={t} type="button" role="radio" aria-checked={t === tone} aria-label={TONE_NAME[t]} title={TONE_NAME[t]}
          className={`ss-dot tone-${t}`} onMouseDown={e => e.preventDefault()} onClick={() => onPick(t)} />
      ))}
    </span>
  );
}

type Drag = { id: string; from: number; to: number; dx: number; dy: number };

export function SpaceStrip({ spaceId, from }: { spaceId: string; /** The grid column the strip starts in. */ from: number }) {
  const [strip, setStrip] = useState<Strip | null>(null);
  const [draftTone, setDraftTone] = useState<Tone | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [fade, setFade] = useState({ l: false, r: false });
  const cur = useRef<Strip | null>(null);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const rail = useRef<HTMLDivElement>(null);
  const press = useRef<{ id: string; x: number; y: number; scroll: number; moved: boolean; slot: number; from: number } | null>(null);
  const justDragged = useRef(false);
  const before = useRef<Map<string, DOMRect> | null>(null);
  const refocus = useRef<string | null>(null);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!dirty.current || !cur.current) return true;
    dirty.current = false;
    try { await saveStrip(spaceId, cur.current); return true; } catch { dirty.current = true; return false; }
  }, [spaceId]);

  // Another space: save this one, then open that one.
  useEffect(() => {
    let live = true;
    cur.current = null; setStrip(null); setDraftTone(null); setDrag(null); setLeaving(null);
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

  /** Notes where they stand now, so the row can glide them to wherever the next change puts them. */
  const snap = () => {
    const r = rail.current;
    if (!r) return;
    const m = new Map<string, DOMRect>();
    r.querySelectorAll<HTMLElement>("[data-flip]").forEach(el => m.set(el.dataset.flip!, el.getBoundingClientRect()));
    before.current = m;
  };

  // FLIP: after a note is added, removed or moved, every other one slides from its old place to its new one.
  useLayoutEffect(() => {
    const prev = before.current, r = rail.current;
    before.current = null;
    if (r && prev) {
      const els = [...r.querySelectorAll<HTMLElement>("[data-flip]")];
      for (const el of els) { el.style.transition = "none"; el.style.transform = "none"; }
      const moved = els.map(el => {
        const p = prev.get(el.dataset.flip!), now = el.getBoundingClientRect();
        return p ? { el, dx: p.left - now.left, dy: p.top - now.top } : { el, dx: 0, dy: 0 };
      });
      for (const { el, dx, dy } of moved) el.style.transform = dx || dy ? `translate(${dx}px, ${dy}px)` : "";
      void r.offsetWidth;
      for (const { el } of moved) { el.style.transition = ""; el.style.transform = ""; }
    }
    if (refocus.current && r) {
      r.querySelector<HTMLElement>(`[data-sid="${CSS.escape(refocus.current)}"] .ss-text`)?.focus();
      refocus.current = null;
    }
  });

  // Soft fades at whichever edge of the row has more notes past it.
  const edges = useCallback(() => {
    const r = rail.current;
    if (!r) return;
    const l = r.scrollLeft > 2, rt = r.scrollLeft + r.clientWidth < r.scrollWidth - 2;
    setFade(f => (f.l === l && f.r === rt ? f : { l, r: rt }));
  }, []);
  useEffect(() => {
    const r = rail.current;
    if (!r) return;
    edges();
    const ro = new ResizeObserver(edges);
    ro.observe(r);
    for (const c of r.children) ro.observe(c);
    return () => ro.disconnect();
  }, [edges, strip, draftTone]);

  if (!strip) return <section className="space-strip" style={{ ["--ss-from" as string]: from }} aria-label="Top of mind" aria-busy="true" />;

  const writing = draftTone !== null;
  const canPeel = strip.stickies.length < MAX_STICKIES && !writing;
  const peelTone = strip.stickies.length ? nextTone(strip.stickies[strip.stickies.length - 1].tone) : "yellow";

  const peel = () => { if (!canPeel) return; snap(); setDraftTone(peelTone); };
  const remove = (id: string) => {
    if (leaving) return;
    // Keyboard users land on the neighbouring note rather than nowhere.
    const list = cur.current?.stickies ?? [], at = list.findIndex(x => x.id === id);
    if (rail.current?.contains(document.activeElement)) refocus.current = (list[at + 1] ?? list[at - 1])?.id ?? null;
    setLeaving(id);
    window.setTimeout(() => { snap(); change(st => removeSticky(st, id)); setLeaving(null); }, LEAVE_MS);
  };

  // ---- drag to reorder (pointer events: Tauri on Windows swallows HTML drag and drop) ----
  const down = (e: RPointerEvent, id: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button.ss-x, button.ss-dot, textarea")) return;
    const r = rail.current, list = cur.current?.stickies ?? [], at = list.findIndex(x => x.id === id);
    if (!r || at < 0) return;
    const els = [...r.querySelectorAll<HTMLElement>("[data-sid]")];
    const slot = els.length > 1 ? els[1].offsetLeft - els[0].offsetLeft : (els[0]?.offsetWidth ?? 148) + 14;
    press.current = { id, x: e.clientX, y: e.clientY, scroll: r.scrollLeft, moved: false, slot, from: at };
  };
  const move = (e: RPointerEvent) => {
    const p = press.current, r = rail.current;
    if (!p || !r) return;
    if (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return;
    if (!p.moved) { p.moved = true; e.currentTarget.setPointerCapture(e.pointerId); }
    // Near an edge of a full row, keep it scrolling so a note can travel the whole way.
    const box = r.getBoundingClientRect();
    if (e.clientX < box.left + 36) r.scrollLeft -= 10;
    else if (e.clientX > box.right - 36) r.scrollLeft += 10;
    const dx = e.clientX - p.x + (r.scrollLeft - p.scroll), dy = Math.max(-8, Math.min(8, e.clientY - p.y));
    const n = cur.current?.stickies.length ?? 1;
    const to = Math.max(0, Math.min(n - 1, p.from + Math.round(dx / p.slot)));
    setDrag({ id: p.id, from: p.from, to, dx, dy });
  };
  const up = () => {
    const p = press.current;
    press.current = null;
    if (!p?.moved) return;
    justDragged.current = true;
    window.setTimeout(() => { justDragged.current = false; }, 0);
    const d = drag, list = cur.current?.stickies ?? [];
    snap();
    if (d && d.to !== d.from && list[d.to]) change(st => moveSticky(st, d.id, list[d.to].id));
    setDrag(null);
  };
  const cancel = () => { press.current = null; setDrag(null); };
  const shiftFor = (i: number, id: string): number => {
    if (!drag || drag.id === id) return 0;
    const slot = press.current?.slot ?? 162;
    if (drag.to > drag.from && i > drag.from && i <= drag.to) return -slot;
    if (drag.to < drag.from && i < drag.from && i >= drag.to) return slot;
    return 0;
  };

  const keys = (e: KeyboardEvent, id: string) => {
    if (e.key === "Delete") { e.preventDefault(); remove(id); return; }
    if (!e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    const list = cur.current?.stickies ?? [], at = list.findIndex(x => x.id === id), to = list[at + (e.key === "ArrowRight" ? 1 : -1)];
    if (!to) return;
    snap(); refocus.current = id;
    change(st => moveSticky(st, id, to.id));
  };
  const wheel = (e: RWheelEvent<HTMLDivElement>) => {
    const r = e.currentTarget;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || r.scrollWidth <= r.clientWidth) return;
    r.scrollLeft += e.deltaY;
  };

  return (
    <section className="space-strip" data-folded={strip.folded || undefined} style={{ ["--ss-from" as string]: from }} aria-label="Top of mind">
      <header className="ss-head">
        <button type="button" className="ss-fold" aria-expanded={!strip.folded} onClick={() => change(s => setFolded(s, !s.folded))} title={strip.folded ? "Open Top of mind" : "Fold Top of mind"}>
          <ChevronDown size={13} strokeWidth={1.7} aria-hidden="true" />
          <span className="ss-title">Top of mind</span>
        </button>

        {strip.folded && (
          <button type="button" className="ss-tabs" onClick={() => change(s => setFolded(s, false))} aria-label="Open Top of mind">
            {strip.stickies.length === 0 && <span className="ss-tabs-empty">No notes yet</span>}
            {strip.stickies.map(s => (
              <span key={s.id} className={`ss-tab tone-${s.tone}`} style={{ ["--tilt" as string]: `${tiltFor(s.id) * 0.6}deg` }}>
                {firstWords(s.text)}
              </span>
            ))}
          </button>
        )}
      </header>

      {!strip.folded && (
        <div className="ss-body">
          <div ref={rail} className="ss-rail" data-fade-l={fade.l || undefined} data-fade-r={fade.r || undefined} onScroll={edges} onWheel={wheel}>
            {/* The notes themselves. */}
            <ul className="ss-row" aria-label="Sticky notes" data-dragging={drag ? "" : undefined}>
              {strip.stickies.map((s, i) => {
                const dragging = drag?.id === s.id;
                const style = {
                  ["--tilt" as string]: `${tiltFor(s.id)}deg`,
                  ["--dx" as string]: `${dragging ? drag.dx : shiftFor(i, s.id)}px`,
                  ["--dy" as string]: `${dragging ? drag.dy : 0}px`,
                } as CSSProperties;
                return (
                  <li key={s.id} data-sid={s.id} data-flip={s.id} style={style}
                    className={`ss-note tone-${s.tone}${dragging ? " is-dragging" : ""}${leaving === s.id ? " is-leaving" : ""}`}
                    onPointerDown={e => down(e, s.id)} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}
                    onClickCapture={e => { if (justDragged.current) { e.preventDefault(); e.stopPropagation(); } }}
                    onKeyDown={e => keys(e, s.id)}>
                    <div className="ss-sheet">
                      <div className="ss-paper">
                        <Inline value={s.text} label="Sticky note" multiline onCommit={text => { snap(); change(st => editSticky(st, s.id, text)); }} />
                        <button type="button" className="ss-x" aria-label="Remove note" title="Remove (Delete)" onClick={() => remove(s.id)}>
                          <X size={11} strokeWidth={2} aria-hidden="true" />
                        </button>
                        <ToneDots tone={s.tone} onPick={t => change(st => toneSticky(st, s.id, t))} />
                      </div>
                    </div>
                  </li>
                );
              })}
              {writing && (
                <li className={`ss-note ss-draft tone-${draftTone}`} data-flip="__draft" style={{ ["--tilt" as string]: "0.4deg" } as CSSProperties}>
                  <div className="ss-sheet">
                    <div className="ss-paper">
                      <Draft onDone={text => {
                        const tone = draftTone;
                        snap();
                        if (text.trim()) {
                          const id = makeId();
                          change(st => addSticky(st, text, id, tone));
                        }
                        setDraftTone(null);
                      }} />
                      <ToneDots tone={draftTone} onPick={setDraftTone} />
                    </div>
                  </div>
                </li>
              )}
            </ul>

            {/* The pad of blank stickies. The top sheet is the colour the next note will be. */}
            <div className="ss-pad-slot" data-flip="__pad">
              <button type="button" className={`ss-pad tone-${peelTone}`} onClick={peel} disabled={!canPeel}
                aria-label="New sticky note" title={strip.stickies.length >= MAX_STICKIES ? `The strip holds ${MAX_STICKIES} notes` : "New note"}>
                <span className="ss-pad-sheet" aria-hidden="true" />
                <span className="ss-pad-sheet" aria-hidden="true" />
                <span className="ss-pad-sheet ss-pad-top" aria-hidden="true">
                  <Plus size={14} strokeWidth={1.8} aria-hidden="true" /><span>New note</span>
                </span>
              </button>
              
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
