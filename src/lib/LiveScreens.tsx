import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { RefreshCw, X } from "lucide-react";
import { flushEditors } from "./windowCloseSave";
import { onDevServer } from "./devServer";
import { looseStamp, refreshLooseMods } from "../mods/looseMods";
import "../styles/live-screens.css";

const every = 3000;
const fast = 1000;

type Screens = { dev: string | null; home: string };


/** Saves open editors, carries the page settings over, and moves the window to other screens. */
async function moveTo(url: string) {
  await flushEditors();
  const values: Record<string, string> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key !== null) values[key] = localStorage.getItem(key) ?? "";
  }
  await invoke("live_edit_carry", { data: JSON.stringify(values) });
  location.replace(url + location.search + location.hash);
}

async function reloadSaved() {
  await flushEditors();
  location.reload();
}

/**
 * Keeps the main window on the newest screens:
 * - Live editing on: moves to the development server, where each saved change shows in about a second.
 * - Live editing off again: moves back to the app's own screens.
 * - A loose-file mod rebuilt: swaps it in place. A mod added or removed: reloads.
 * - New screens pushed (scripts\Push-Screens.ps1): offers a reload.
 */
export function LiveScreens() {
  const first = useRef<string | null | undefined>(undefined);
  const mods = useRef<string | undefined>(undefined);
  const moving = useRef(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (getCurrentWindow().label !== "main") return;
    let stop = false;
    const check = async () => {
      if (moving.current) return;
      try {
        const screens = await invoke<Screens>("live_edit_screens");
        if (stop) return;
        const target = screens.dev ?? screens.home;
        if (screens.dev ? !onDevServer() : onDevServer()) {
          moving.current = true;
          await moveTo(target).catch(() => { moving.current = false; });
          return;
        }
      } catch { /* An older core has no live editing. */ }
      try {
        const stamp = await looseStamp();
        if (stop) return;
        if (mods.current === undefined) mods.current = stamp;
        else if (stamp !== mods.current) {
          mods.current = stamp;
          if (await refreshLooseMods()) { moving.current = true; await reloadSaved(); return; }
        }
      } catch { /* Keep the mods already loaded. */ }
      if (onDevServer()) return;
      try {
        const stamp = await invoke<string | null>("live_ui_stamp");
        if (stop) return;
        if (first.current === undefined) first.current = stamp;
        else if (stamp && stamp !== first.current) setReady(true);
      } catch { /* An older core has no live screens; nothing to offer. */ }
    };
    void check();
    const id = window.setInterval(check, onDevServer() ? fast : every);
    return () => { stop = true; window.clearInterval(id); };
  }, []);

  if (!ready) return null;
  const reload = async () => {
    setBusy(true);
    await reloadSaved();
  };
  return <div className="live-screens" role="status">
    <span>The app was updated.</span>
    <button type="button" className="btn-primary" onClick={() => void reload()} disabled={busy}>
      <RefreshCw aria-hidden="true" />{busy ? "Saving…" : "Reload"}
    </button>
    <button type="button" className="live-screens-x" aria-label="Later" title="Later"
      onClick={() => { first.current = null; setReady(false); }}><X aria-hidden="true" /></button>
  </div>;
}
