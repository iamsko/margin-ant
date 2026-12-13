// The window has no system title bar. This is a thin strip to drag it by, and small buttons to minimise, maximise and close.
import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, Copy, X, Maximize, Minimize } from "lucide-react";
import "../styles/window-chrome.css";

export function WindowChrome() {
  const win = getCurrentWindow();
  const [maxed, setMaxed] = useState(false);
  useEffect(() => {
    document.documentElement.classList.add("has-window-chrome");
    return () => document.documentElement.classList.remove("has-window-chrome");
  }, []);
  const [full, setFull] = useState(false);
  const wasMaxed = useRef(false);
  const toggleFull = useCallback(async () => {
    const w = getCurrentWindow();
    const next = !(await w.isFullscreen());
    // Windows can leave the taskbar showing if a maximised window goes full screen, so restore it first.
    if (next) { wasMaxed.current = await w.isMaximized(); if (wasMaxed.current) await w.unmaximize(); }
    await w.setFullscreen(next);
    if (!next && wasMaxed.current) { wasMaxed.current = false; await w.maximize(); }
    setFull(next);
  }, []);
  useEffect(() => {
    // F11 everywhere. Capture phase, so a room with its own F11 does not toggle a second time.
    const key = (e: KeyboardEvent) => {
      if (e.key !== "F11" || e.repeat) return;
      e.preventDefault(); e.stopImmediatePropagation();
      void toggleFull();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [toggleFull]);
  useEffect(() => {
    let live = true;
    const read = () => {
      void win.isMaximized().then(v => { if (live) setMaxed(v); }).catch(() => undefined);
      void win.isFullscreen().then(v => { if (live) setFull(v); }).catch(() => undefined);
    };
    read();
    const off = win.onResized(read);
    return () => { live = false; void off.then(f => f()).catch(() => undefined); };
  }, [win]);
  return (
    <>
      <div className="win-drag" data-tauri-drag-region onDoubleClick={() => void win.toggleMaximize()} />
      <div className="win-buttons" role="group" aria-label="Window">
        <button type="button" aria-label={full ? "Leave full screen" : "Full screen"} title={full ? "Leave full screen (F11)" : "Full screen (F11)"} onClick={() => void toggleFull()} data-testid="win-fullscreen">{full ? <Minimize size={14} /> : <Maximize size={14} />}</button>
        <button type="button" aria-label="Minimise" title="Minimise" onClick={() => void win.minimize()}><Minus size={14} /></button>
        <button type="button" aria-label={maxed ? "Restore" : "Maximise"} title={maxed ? "Restore" : "Maximise"} onClick={() => void win.toggleMaximize()}>{maxed ? <Copy size={12} /> : <Square size={12} />}</button>
        <button type="button" className="is-close" aria-label="Close" title="Close" onClick={() => void win.close()}><X size={15} /></button>
      </div>
    </>
  );
}
