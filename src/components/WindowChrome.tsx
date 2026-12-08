// The window has no system title bar. This is a thin strip to drag it by, and small buttons to minimise, maximise and close.
import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, Copy, X } from "lucide-react";
import "../styles/window-chrome.css";

export function WindowChrome() {
  const win = getCurrentWindow();
  const [maxed, setMaxed] = useState(false);
  useEffect(() => {
    document.documentElement.classList.add("has-window-chrome");
    return () => document.documentElement.classList.remove("has-window-chrome");
  }, []);
  useEffect(() => {
    let live = true;
    const read = () => { void win.isMaximized().then(v => { if (live) setMaxed(v); }).catch(() => undefined); };
    read();
    const off = win.onResized(read);
    return () => { live = false; void off.then(f => f()).catch(() => undefined); };
  }, [win]);
  return (
    <>
      <div className="win-drag" data-tauri-drag-region onDoubleClick={() => void win.toggleMaximize()} />
      <div className="win-buttons" role="group" aria-label="Window">
        <button type="button" aria-label="Minimise" title="Minimise" onClick={() => void win.minimize()}><Minus size={14} /></button>
        <button type="button" aria-label={maxed ? "Restore" : "Maximise"} title={maxed ? "Restore" : "Maximise"} onClick={() => void win.toggleMaximize()}>{maxed ? <Copy size={12} /> : <Square size={12} />}</button>
        <button type="button" className="is-close" aria-label="Close" title="Close" onClick={() => void win.close()}><X size={15} /></button>
      </div>
    </>
  );
}
