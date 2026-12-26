// Sticky notes. In the Focus room: write, resize, double-click to lift and move, pin to lock.
// Pop one out and it becomes its own small window that floats above everything, on any screen.
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { ArrowDownLeft, ArrowUpRight, Bold, Minus, Plus, Type, X } from "lucide-react";
import { STICKY_DEFAULTS, type Sticky, type StickyColor, type StickyFont } from "./stickyStore";
import { popOut } from "./floatingStickies";

const COLORS: StickyColor[] = ["paper", "signal", "mint", "lilac", "graphite"];
const FONTS: { id: StickyFont; name: string }[] = [
  { id: "sans", name: "Sans" }, { id: "serif", name: "Serif" }, { id: "mono", name: "Mono" }, { id: "condensed", name: "Narrow" },
];
const MIN_W = 190, MIN_H = 150, MAX_W = 640, MAX_H = 620;
export const SIZE_MIN = 11, SIZE_MAX = 40;

export function newSticky(list: Sticky[], area: DOMRect): Sticky {
  const n = list.reduce((m, s) => Math.max(m, s.n), 0) + 1;
  const offset = (list.filter(s => !s.floating).length % 5) * 26;
  const w = 250, h = 220;
  return {
    ...STICKY_DEFAULTS,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, n, text: "",
    // Near the top right, beside the notes column, so it doesn't land on the timer.
    x: Math.max(16, area.width - 360 - w - offset), y: 74 + offset, w, h,
    color: COLORS[(n - 1) % COLORS.length], pinned: false, z: list.reduce((m, s) => Math.max(m, s.z), 0) + 1, created: Date.now(),
  };
}

// ---------- The note itself, used in the room and in its own window ----------

export function StickyCard({ s, onPatch, onDelete, lifted = false, rail, tools, className = "", style, ...events }: {
  s: Sticky; onPatch: (change: Partial<Sticky>) => void; onDelete: () => void; lifted?: boolean;
  /** Extra props for the top bar, such as window dragging. */
  rail?: React.HTMLAttributes<HTMLElement>;
  /** Buttons before the pin, such as pop out or dock. */
  tools?: ReactNode; className?: string; style?: React.CSSProperties;
} & React.HTMLAttributes<HTMLElement>) {
  const [format, setFormat] = useState(false);
  const words = s.text.trim() ? s.text.trim().split(/\s+/).length : 0;
  const fresh = Date.now() - s.created < 650;
  return (
    <article {...events} className={`sticky ${className}`} data-sticky={s.id} data-color={s.color} data-pinned={s.pinned || undefined}
      data-lifted={lifted || undefined} data-pop={fresh || undefined} style={style} aria-label={`Sticky note ${s.n}${s.pinned ? ", pinned" : ""}`}>
      <header className="sticky-rail" {...rail}>
        <span className="sticky-grip" aria-hidden="true" />
        <span className="sticky-id">N°{String(s.n).padStart(2, "0")}</span>
        <span className="sticky-state">{s.pinned ? "PINNED" : lifted ? "MOVE" : ""}</span>
        <button type="button" className="sticky-btn" aria-label="Text style" aria-expanded={format} title="Font, size and bold" onClick={() => setFormat(v => !v)}><Type size={12} strokeWidth={2.4} /></button>
        <button type="button" className="sticky-swatch sticky-btn" aria-label="Change colour" title="Change colour"
          onClick={() => onPatch({ color: COLORS[(COLORS.indexOf(s.color) + 1) % COLORS.length] })} />
        {tools}
        <button type="button" className="sticky-pin sticky-btn" aria-pressed={s.pinned} aria-label={s.pinned ? "Unpin" : "Pin in place"}
          title={s.pinned ? "Unpin to move it again" : "Pin in place"} onClick={() => onPatch({ pinned: !s.pinned })}><i /></button>
        <button type="button" className="sticky-close sticky-btn" aria-label="Delete note" title="Delete" onClick={onDelete}><X size={12} strokeWidth={2.4} /></button>
      </header>
      {format && (
        <div className="sticky-format" role="toolbar" aria-label="Text style">
          <div className="sticky-seg" role="radiogroup" aria-label="Font">
            {FONTS.map(f => <button key={f.id} type="button" role="radio" aria-checked={s.font === f.id} data-font={f.id} onClick={() => onPatch({ font: f.id })}>{f.name}</button>)}
          </div>
          <div className="sticky-size" aria-label="Text size">
            <button type="button" aria-label="Smaller text" onClick={() => onPatch({ size: Math.max(SIZE_MIN, s.size - 1) })} disabled={s.size <= SIZE_MIN}><Minus size={11} strokeWidth={2.6} /></button>
            <output>{s.size}</output>
            <button type="button" aria-label="Larger text" onClick={() => onPatch({ size: Math.min(SIZE_MAX, s.size + 1) })} disabled={s.size >= SIZE_MAX}><Plus size={11} strokeWidth={2.6} /></button>
          </div>
          <button type="button" className="sticky-bold" aria-pressed={s.bold} aria-label="Bold" onClick={() => onPatch({ bold: !s.bold })}><Bold size={12} strokeWidth={2.8} /></button>
        </div>
      )}
      <textarea className="sticky-text" value={s.text} placeholder="Write something…" aria-label={`Note ${s.n}`} readOnly={lifted}
        autoFocus={fresh} spellCheck={false} data-font={s.font}
        style={{ fontSize: s.size, fontWeight: s.bold ? 700 : 400 }}
        onChange={e => onPatch({ text: e.target.value })} onKeyDown={e => e.stopPropagation()} />
      <footer className="sticky-foot">
        <span>{words ? `${words} word${words === 1 ? "" : "s"}` : "empty"}</span>
        <span>{lifted ? "drag · double-click to set down" : s.pinned ? "" : s.floating ? "drag the top bar to move" : "double-click to move"}</span>
      </footer>
    </article>
  );
}

// ---------- Notes inside the Focus room ----------

type Box = { x: number; y: number; w: number; h: number };
type Bounds = { width: number; height: number };

// Project the saved note into the current room. Resizing or hiding the pane
// must never rewrite its position in the user's full-size workspace.
function visibleBox({ x, y, w, h }: Box, bounds: Bounds): Box {
  if (!bounds.width || !bounds.height) return { x, y, w, h };
  const width = Math.min(w, Math.max(1, bounds.width - 16));
  const height = Math.min(h, Math.max(1, bounds.height - 16));
  return {
    x: Math.max(8, Math.min(x, bounds.width - width - 8)),
    y: Math.max(8, Math.min(y, bounds.height - height - 8)),
    w: width, h: height,
  };
}

export function Stickies({ stickies, update, area }: {
  stickies: Sticky[]; update: (change: (list: Sticky[]) => Sticky[]) => void; area: React.RefObject<HTMLElement | null>;
}) {
  const [lifted, setLifted] = useState<string | null>(null);
  const [moving, setMoving] = useState<{ id: string; box: Box } | null>(null);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [, tick] = useState(0);
  const shown = stickies.filter(s => !s.floating);
  const hasNotes = shown.length > 0;
  const [bounds, setBounds] = useState<Bounds>({ width: 0, height: 0 });
  useEffect(() => {
    const room = area.current;
    if (!room || !hasNotes) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = room;
      if (width && height) setBounds(prev => prev.width === width && prev.height === height ? prev : { width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(room);
    return () => observer.disconnect();
  }, [area, hasNotes]);
  const latest = useRef(stickies);
  latest.current = stickies;

  useEffect(() => { const t = window.setTimeout(() => tick(v => v + 1), 700); return () => window.clearTimeout(t); }, [stickies.length]);
  useEffect(() => {
    if (!lifted) return;
    const away = (e: PointerEvent) => { if (!(e.target as Element).closest(`[data-sticky="${lifted}"]`)) setLifted(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); setLifted(null); } };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", key, true); };
  }, [lifted]);

  const patch = (id: string, change: Partial<Sticky>) => update(list => list.map(s => s.id === id ? { ...s, ...change } : s));
  const toFront = (id: string) => {
    const top = latest.current.reduce((m, s) => Math.max(m, s.z), 0);
    const s = latest.current.find(x => x.id === id);
    if (s && s.z < top) patch(id, { z: top + 1 });
  };

  function drag(e: ReactPointerEvent<HTMLElement>, s: Sticky, mode: "move" | "resize") {
    if (e.button !== 0 || !bounds.width || !bounds.height) return;
    e.preventDefault(); e.stopPropagation();
    toFront(s.id);
    const x0 = e.clientX, y0 = e.clientY;
    const start = visibleBox(s, bounds);
    let box = start;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - x0, dy = ev.clientY - y0;
      box = mode === "move" ? visibleBox({ ...start, x: start.x + dx, y: start.y + dy }, bounds)
        : { ...start,
            w: Math.min(bounds.width - start.x - 8, MAX_W, Math.max(MIN_W, start.w + dx)),
            h: Math.min(bounds.height - start.y - 8, MAX_H, Math.max(MIN_H, start.h + dy)) };
      setMoving({ id: s.id, box });
    };
    const up = (event: PointerEvent) => {
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setMoving(null);
      if (event.type === "pointerup" && box !== start) patch(s.id, mode === "move" ? { x: box.x, y: box.y } : box);
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  function remove(id: string) {
    setLeaving(cur => new Set(cur).add(id));
    window.setTimeout(() => {
      update(list => list.filter(s => s.id !== id));
      setLeaving(cur => { const n = new Set(cur); n.delete(id); return n; });
    }, 200);
  }

  /** Where the note is on the screen, so its window opens exactly there. */
  async function lift(id: string, el: HTMLElement) {
    const r = el.getBoundingClientRect();
    let x = window.screenX + r.left, y = window.screenY + (window.outerHeight - window.innerHeight) + r.top;
    if (isTauri()) {
      try {
        const w = getCurrentWindow();
        const [pos, scale] = await Promise.all([w.innerPosition(), w.scaleFactor()]);
        x = pos.x / scale + r.left; y = pos.y / scale + r.top;
      } catch { /* use the browser's guess */ }
    }
    setLifted(null);
    await popOut(id, x, y);
  }

  return (
    <div className="stickies" aria-label="Sticky notes">
      {shown.map(s => {
        const box = visibleBox(moving?.id === s.id ? moving.box : s, bounds);
        const isLifted = lifted === s.id;
        return (
          <StickyCard key={s.id} s={s} lifted={isLifted} onPatch={change => { patch(s.id, change); if (change.pinned && isLifted) setLifted(null); }}
            onDelete={() => remove(s.id)}
            className={[moving?.id === s.id ? "is-dragging" : "", leaving.has(s.id) ? "is-leaving" : ""].join(" ")}
            style={{ left: box.x, top: box.y, width: box.w, height: box.h, zIndex: s.z }}
            tools={isTauri() && (
              <button type="button" className="sticky-btn" aria-label="Pop out onto the desktop" title="Pop out: float it anywhere, on any screen"
                onClick={e => void lift(s.id, (e.currentTarget as HTMLElement).closest(".sticky") as HTMLElement)}><ArrowUpRight size={13} strokeWidth={2.4} /></button>
            )}
            onPointerDown={e => { toFront(s.id); if (isLifted) drag(e, s, "move"); }}
            onDoubleClick={e => {
              if (s.pinned || (e.target as Element).closest("button, .sticky-format")) return;
              e.preventDefault();
              // A double-click also selects a word; lifting the note should not.
              window.getSelection()?.removeAllRanges();
              (document.activeElement as HTMLElement | null)?.blur();
              setLifted(isLifted ? null : s.id);
            }}>
          </StickyCard>
        );
      })}
      {shown.filter(s => !s.pinned).map(s => {
        const box = visibleBox(moving?.id === s.id ? moving.box : s, bounds);
        return <i key={`r-${s.id}`} className="sticky-resize" aria-hidden="true" style={{ left: box.x + box.w - 18, top: box.y + box.h - 18, zIndex: s.z + 1 }}
          onPointerDown={e => drag(e, s, "resize")} />;
      })}
    </div>
  );
}

// ---------- A note floating in its own window ----------

export function StickyWindowCard({ s, onPatch, onDelete }: { s: Sticky; onPatch: (change: Partial<Sticky>) => void; onDelete: () => void }) {
  const win = getCurrentWindow();
  // Remember where the window sits so it reopens there.
  useEffect(() => {
    let t = 0;
    const save = () => {
      window.clearTimeout(t);
      t = window.setTimeout(async () => {
        try {
          const [pos, size, scale] = await Promise.all([win.outerPosition(), win.innerSize(), win.scaleFactor()]);
          onPatch({ floating: { x: pos.x / scale, y: pos.y / scale, w: size.width / scale, h: size.height / scale } });
        } catch { /* window closing */ }
      }, 300);
    };
    const off = [win.onMoved(save), win.onResized(save)];
    return () => { window.clearTimeout(t); off.forEach(p => void p.then(f => f())); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <StickyCard s={s} onPatch={onPatch} onDelete={() => { onDelete(); void win.close(); }} className="is-window"
      rail={{
        onPointerDown: e => {
          if (e.button !== 0 || s.pinned || (e.target as Element).closest("button")) return;
          e.preventDefault();
          void win.startDragging();
        },
      }}
      tools={
        <button type="button" className="sticky-btn" aria-label="Put back in the Focus room" title="Put back in the Focus room"
          onClick={() => { onPatch({ floating: null }); void win.close(); }}><ArrowDownLeft size={13} strokeWidth={2.4} /></button>
      } />
  );
}
