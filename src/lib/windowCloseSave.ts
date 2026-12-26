import { useContext, useEffect, useRef } from "react";
import { PaneId } from "../windows/paneScope";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow, type CloseRequestedEvent } from "@tauri-apps/api/window";
import { message } from "@tauri-apps/plugin-dialog";

type Save = (retry: boolean, pane?: string) => void | boolean | Promise<void | boolean>;
const editors = new Map<Save, { pane: string; pendingDocument?: () => string | undefined }>();
let listening = false;
let closing = false;

export async function flushEditors(retry = false, pane?: string) {
  let saved = true;
  const patience = new Promise<false>(resolve => window.setTimeout(() => resolve(false), 10_000));
  for (const [save, { pane: id }] of editors) {
    if (pane && pane !== id) continue;
    try {
      // Waiting for ever would leave the window stuck open; after ten seconds say it was not saved.
      if (await Promise.race([save(retry, pane), patience]) === false) saved = false;
    } catch {
      saved = false;
    }
  }
  return saved;
}

async function onClose(event: CloseRequestedEvent) {
  if (closing) { event.preventDefault(); return; }
  closing = true;
  try {
    if (await flushEditors()) return;
    const pending = new Set([...editors.values()].map(e => e.pendingDocument?.()).filter(Boolean));
    if (pending.size) {
      const rooms = [...pending].join(" and ");
      const choice = await message("You have unsaved changes in " + rooms + ". Keep editing to save your files before closing.", {
        title: "Close Margin Ant?", kind: "warning",
        buttons: { ok: "Close without saving", cancel: "Keep editing" },
      });
      if (choice !== "Close without saving") event.preventDefault();
      return;
    }
    const choice = await message("Your latest changes could not be saved. You can keep editing and try saving again.", {
      title: "Close Margin Ant?", kind: "warning",
      buttons: { yes: "Retry save", no: "Close without saving", cancel: "Keep editing" },
    });
    if (choice === "Close without saving") return;
    if (choice === "Retry save" && await flushEditors(true)) return;
    event.preventDefault();
  } catch {
    event.preventDefault();
  } finally {
    closing = false;
  }
}

export function ensureCloseHandler() {
  // Each Tauri close listener can destroy the window after its callback returns.
  // A single listener must wait for all mounted editors before allowing that.
  if (isTauri() && !listening) {
    listening = true;
    void getCurrentWindow().onCloseRequested(onClose).catch(error => {
      listening = false;
      console.error("Could not listen for window close requests", error);
    });
  }
}

// Embedded document sessions can outlive their React pane while parked.
// They must still participate in the single native close handshake.
export function registerWindowSave(pane: string, flush: Save, pendingDocument?: () => string | undefined) {
  editors.set(flush, { pane, pendingDocument });
  ensureCloseHandler();
  return () => { editors.delete(flush); };
}

export function useWindowCloseSave(save: Save) {
  const pane = useContext(PaneId);
  const current = useRef(save);
  current.current = save;
  useEffect(() => registerWindowSave(pane, (retry, target) => current.current(retry, target)), [pane]);
}
