// The Routine's smaller pieces: the routine switcher with ready-made weeks, the sheet settings,
// the wallpaper menu, the empty-sheet starter picker, and the hours and goals drawer.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Check, ChevronDown, Copy, FilePlus2, Paintbrush, Trash2, X } from "lucide-react";
import {
  DAY_MIN, LATEST, STARTERS, categoryMinutes, timeLabel, unplannedMinutes,
  type Routine, type Starter,
} from "./routineModel";
import { IMAGE_SIZES, canvasBlob, drawRoutine, type ImageSize } from "./routineImage";

export function hoursText(minutes: number): string {
  const h = Math.round(minutes / 6) / 10;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}

/** A small menu that closes on a click elsewhere or Escape. */
export function Pop({ open, onClose, className, children, label }: { open: boolean; onClose: () => void; className?: string; children: ReactNode; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!box.current?.contains(t) && !t.closest?.("[data-pop-trigger]")) onClose();
    };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", key, true); };
  }, [open, onClose]);
  if (!open) return null;
  return <div ref={box} className={`rt-pop ${className ?? ""}`} role="dialog" aria-label={label} onKeyDown={e => e.stopPropagation()}>{children}</div>;
}

// ---------- Switching routines ----------

export function RoutineMenu({ active, shelf, onSwitch, onRename, onNew, onDuplicate, onDelete, onStarter }: {
  active: Routine; shelf: Routine[];
  onSwitch: (id: string) => void; onRename: (title: string) => void; onNew: () => void; onDuplicate: () => void; onDelete: () => void; onStarter: (s: Starter) => void;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const all = [active, ...shelf].sort((a, b) => a.title.localeCompare(b.title));
  return (
    <div className="rt-popwrap">
      <button type="button" className="rt-menu-btn" data-pop-trigger aria-expanded={open} onClick={() => setOpen(v => !v)}>
        <span>{active.title || "Untitled routine"}</span><ChevronDown size={14} />
      </button>
      <Pop open={open} onClose={close} className="rt-pop-routines" label="Routines">
        <input className="rt-pop-name" value={active.title} aria-label="Routine name" placeholder="Name this routine" onChange={e => onRename(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter") close(); }} />
        <p className="rt-pop-label">Your routines</p>
        {all.map(r => (
          <button key={r.id} type="button" className="rt-pop-item" aria-pressed={r.id === active.id} onClick={() => { onSwitch(r.id); close(); }}>
            <span>{r.title || "Untitled routine"}</span>{r.id === active.id && <Check size={14} />}
          </button>
        ))}
        <div className="rt-pop-row">
          <button type="button" onClick={() => { onNew(); close(); }}><FilePlus2 size={13} /> New</button>
          <button type="button" onClick={() => { onDuplicate(); close(); }}><Copy size={13} /> Duplicate</button>
          {shelf.length > 0 && <button type="button" className="is-danger" onClick={() => { if (confirm(`Delete “${active.title}”? This cannot be undone.`)) { onDelete(); close(); } }}><Trash2 size={13} /> Delete</button>}
        </div>
        <p className="rt-pop-label">Start from a ready-made week</p>
        {STARTERS.map(s => (
          <button key={s.id} type="button" className="rt-pop-item is-starter" onClick={() => { onStarter(s); close(); }}>
            <span>{s.name}</span><small>{s.blurb}</small>
          </button>
        ))}
      </Pop>
    </div>
  );
}

/** Shown on an empty sheet. */
export function StarterPicker({ onStarter, onPaint }: { onStarter: (s: Starter) => void; onPaint: () => void }) {
  return (
    <div className="rt-empty">
      <div className="rt-empty-card">
        <h3>What does your day look like?</h3>
        <p>Start from a ready-made week and change it, or draw your own on the timeline.</p>
        <div className="rt-empty-grid">
          {STARTERS.map(s => (
            <button key={s.id} type="button" onClick={() => onStarter(s)}><strong>{s.name}</strong><span>{s.blurb}</span></button>
          ))}
        </div>
        <button type="button" className="rt-empty-paint" onClick={onPaint}><Paintbrush size={14} /> Paint my own</button>
      </div>
    </div>
  );
}

// ---------- Sheet settings ----------

export function SheetSettings({ routine, hour24, onChange, onUndo, onRedo, onReview, onPaint, onClear, children }: {
  routine: Routine; hour24: boolean; onChange: (change: Partial<Routine>) => void;
  onUndo?: () => void; onRedo?: () => void; onReview: () => void; onPaint: () => void; onClear: () => void; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const close = (job: () => void) => () => { setOpen(false); job(); };
  const run = async (job: () => Promise<boolean>, done: string) => {
    setNote("Drawing…");
    try { setNote(await job() ? done : ""); } catch (e) { setNote(`Could not do that: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const starts = Array.from({ length: 48 }, (_, i) => i * 30).filter(t => t <= routine.to - 60 && t <= DAY_MIN - 60);
  const ends: number[] = [];
  for (let t = routine.from + 60; t <= LATEST; t += 30) ends.push(t);
  const endName = (t: number) => t === DAY_MIN ? "Midnight" : t > DAY_MIN ? `${timeLabel(t, hour24)}, next day` : timeLabel(t, hour24);
  return (
    <div className="rt-popwrap">
      <span data-pop-trigger onClick={() => { setOpen(v => !v); setNote(""); }}>{children}</span>
      <Pop open={open} onClose={() => setOpen(false)} className="rt-pop-settings" label="Routine options">
        <button type="button" className="rt-pop-item" disabled={!onUndo} onClick={onUndo}><span>Undo</span><small>Ctrl+Z</small></button>
        <button type="button" className="rt-pop-item" disabled={!onRedo} onClick={onRedo}><span>Redo</span><small>Ctrl+Shift+Z</small></button>
        <button type="button" className="rt-pop-item" onClick={close(onPaint)}><span>Paint the week</span><small>B</small></button>
        <button type="button" className="rt-pop-item" onClick={close(onReview)}><span>Hours and goals</span></button>
        {IMAGE_SIZES.map(s => (
          <button key={s.id} type="button" className="rt-pop-item" onClick={() => void run(() => saveImage(routine, s, hour24), "Saved.")}><span>Save {s.name.toLowerCase()}</span></button>
        ))}
        {note && <p className="rt-pop-note" role="status">{note}</p>}
        <hr />
        <label>Starts<select value={routine.from} onChange={e => onChange({ from: Number(e.target.value) })}>
          {starts.map(t => <option key={t} value={t}>{timeLabel(t, hour24)}</option>)}
        </select></label>
        <label>Ends<select value={routine.to} onChange={e => onChange({ to: Number(e.target.value) })}>
          {ends.map(t => <option key={t} value={t}>{endName(t)}</option>)}
        </select></label>
        <label>Rows<select value={routine.step} onChange={e => onChange({ step: Number(e.target.value) as Routine["step"] })}>
          <option value={15}>15 minutes</option><option value={30}>30 minutes</option><option value={60}>1 hour</option>
        </select></label>
        <label className="rt-check"><input type="checkbox" checked={routine.alerts} onChange={e => onChange({ alerts: e.target.checked })} />
          <span>Notify me when a block starts</span></label>
        <button type="button" className="rt-pop-clear" disabled={!routine.blocks.length}
          onClick={() => { if (confirm("Clear every block from this routine?")) { onClear(); setOpen(false); } }}>Clear all blocks</button>
      </Pop>
    </div>
  );
}

// ---------- Wallpaper ----------

async function saveImage(r: Routine, size: ImageSize, hour24: boolean): Promise<boolean> {
  const blob = await canvasBlob(drawRoutine(r, size, hour24));
  const name = `${r.title || "Routine"} - ${size.name}.png`.replace(/[\\/:*?"<>|]/g, "");
  if (isTauri()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const path = await save({ defaultPath: name, filters: [{ name: "PNG image", extensions: ["png"] }] });
    if (!path) return false;
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    await invoke("save_png", { path: path.toLowerCase().endsWith(".png") ? path : `${path}.png`, data });
    return true;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}

// ---------- Your week ----------

export function ReviewDrawer({ routine, onTargets, onClose }: {
  routine: Routine;
  onTargets: (targets: Record<string, number>) => void; onClose: () => void;
}) {
  const planned = useMemo(() => categoryMinutes(routine), [routine]);
  const free = useMemo(() => unplannedMinutes(routine), [routine]);
  const cats = routine.categories;
  const total = 7 * DAY_MIN;
  return (
    <aside className="rt-review" aria-label="Hours and goals">
      <header>
        <h3>Hours and goals</h3>
        <button type="button" className="rt-review-close" aria-label="Close" onClick={onClose}><X size={16} /></button>
      </header>

      <section>
        <div className="rt-bar" role="img" aria-label="The week split by category">
          {cats.map(c => planned[c.id] ? <i key={c.id} style={{ flexGrow: planned[c.id] / total, background: c.color }} title={`${c.name}: ${hoursText(planned[c.id])}`} /> : null)}
          {free > 0 && <i className="is-free" style={{ flexGrow: free / total }} title={`Not planned: ${hoursText(free)}`} />}
        </div>
        <table className="rt-hours">
          <thead><tr><th>Category</th><th>Planned</th><th>Weekly goal</th></tr></thead>
          <tbody>
            {cats.map(c => {
              const goal = routine.targets[c.id];
              const have = planned[c.id] ?? 0;
              return (
                <tr key={c.id}>
                  <td><i style={{ background: c.color }} />{c.name}</td>
                  <td>{hoursText(have)}</td>
                  <td>
                    <input type="number" min={0} max={168} step={0.5} placeholder="—" aria-label={`Weekly goal for ${c.name}, in hours`}
                      value={goal ? goal / 60 : ""}
                      onChange={e => {
                        const next = { ...routine.targets };
                        const h = Number(e.target.value);
                        if (e.target.value === "" || !(h > 0)) delete next[c.id]; else next[c.id] = Math.round(h * 60);
                        onTargets(next);
                      }} />
                    {goal ? <span className={have >= goal ? "is-ok" : "is-short"}>{have >= goal ? "on plan" : `${hoursText(goal - have)} short`}</span> : null}
                  </td>
                </tr>
              );
            })}
            <tr className="is-free-row"><td><i />Not planned</td><td>{hoursText(free)}</td><td /></tr>
          </tbody>
        </table>
      </section>
    </aside>
  );
}
