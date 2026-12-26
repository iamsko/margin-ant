// The routine switcher, templates, sheet settings and image export.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Check, ChevronDown, Copy, FilePlus2, Trash2 } from "lucide-react";
import { usePaneKeys } from "../windows/paneScope";
import { STARTERS, type Routine, type Starter } from "./routineModel";
import { IMAGE_SIZES, canvasBlob, drawRoutine, type ImageSize } from "./routineImage";

export function hoursText(minutes: number): string {
  const h = Math.round(minutes / 6) / 10;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}

/** A small menu that closes on a click elsewhere or Escape. */
export function Pop({ open, onClose, className, children, label }: { open: boolean; onClose: () => void; className?: string; children: ReactNode; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const ownsKeys = usePaneKeys();
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!box.current?.parentElement?.contains(t)) onClose();
    };
    const key = (e: KeyboardEvent) => { if (ownsKeys(e) && e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("pointerdown", away, true); window.removeEventListener("keydown", key, true); };
  }, [open, onClose, ownsKeys]);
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
        <p className="rt-pop-label">{active.blocks.length ? "New routine from a template" : "Choose a template"}</p>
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
export function StarterPicker({ onStarter, onBlank }: { onStarter: (s: Starter) => void; onBlank: () => void }) {
  return (
    <div className="rt-empty">
      <div className="rt-empty-card">
        <h3>Plan your week</h3>
        <p>Drag on the calendar to add a block, or try a template.</p>
        <button type="button" className="rt-start-blank" onClick={onBlank}>Start blank</button>
        <div className="rt-empty-grid">
          {STARTERS.map(s => (
            <button key={s.id} type="button" onClick={() => onStarter(s)}><strong>{s.name}</strong><span>{s.blurb}</span></button>
          ))}
        </div>
      </div>
    </div>
  );
}

// ---------- Sheet settings ----------

export function SheetSettings({ routine, hour24, onChange, onUndo, onRedo, onPaint, onClear }: {
  routine: Routine; hour24: boolean; onChange: (change: Partial<Routine>) => void;
  onUndo?: () => void; onRedo?: () => void; onPaint: () => void; onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const close = (job: () => void) => () => { setOpen(false); job(); };
  const run = async (job: () => Promise<boolean>, done: string) => {
    setNote("Drawing…");
    try { setNote(await job() ? done : ""); } catch (e) { setNote(`Could not do that: ${e instanceof Error ? e.message : String(e)}`); }
  };
  return (
    <div className="rt-popwrap">
      <button type="button" className="rt-tool" data-pop-trigger aria-label="Routine settings" title="Routine settings"
        aria-expanded={open} onClick={() => { setOpen(v => !v); setNote(""); }}>Tools<ChevronDown size={13} /></button>
      <Pop open={open} onClose={() => setOpen(false)} className="rt-pop-settings" label="Routine options">
        <button type="button" className="rt-pop-item" disabled={!onUndo} onClick={onUndo}><span>Undo</span><small>Ctrl+Z</small></button>
        <button type="button" className="rt-pop-item" disabled={!onRedo} onClick={onRedo}><span>Redo</span><small>Ctrl+Shift+Z</small></button>
        <button type="button" className="rt-pop-item" onClick={close(onPaint)}><span>Paint the week</span><small>B</small></button>
        {IMAGE_SIZES.map(s => (
          <button key={s.id} type="button" className="rt-pop-item" onClick={() => void run(() => saveImage(routine, s, hour24), "Saved.")}><span>Save {s.name.toLowerCase()}</span></button>
        ))}
        {note && <p className="rt-pop-note" role="status">{note}</p>}
        <hr />
        <label>Interval<select value={routine.step} onChange={e => onChange({ step: Number(e.target.value) as Routine["step"] })}>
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
