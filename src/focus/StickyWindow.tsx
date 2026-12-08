// The page shown inside a floating sticky-note window.
import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { StickyWindowCard } from "./Stickies";
import { useStickies } from "./stickyStore";
import "./focus.css";

export function StickyWindow({ id }: { id: string }) {
  const [list, update] = useStickies();
  const s = list.find(x => x.id === id);
  useEffect(() => { document.documentElement.classList.add("sticky-window-root"); }, []);
  // Deleted, or put back in the Focus room from somewhere else: this window is no longer needed.
  useEffect(() => { if (!s || !s.floating) void getCurrentWindow().close(); }, [s]);
  if (!s) return null;
  const win = getCurrentWindow();
  return (
    <div className="sticky-window">
      <StickyWindowCard s={s} onPatch={change => update(all => all.map(x => x.id === id ? { ...x, ...change } : x))}
        onDelete={() => update(all => all.filter(x => x.id !== id))} />
      {!s.pinned && <i className="sticky-resize is-window" aria-hidden="true"
        onPointerDown={e => { if (e.button === 0) { e.preventDefault(); void win.startResizeDragging("SouthEast"); } }} />}
    </div>
  );
}
