import { useEffect, useRef } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow, type CloseRequestedEvent } from "@tauri-apps/api/window";
import { message } from "@tauri-apps/plugin-dialog";

type Save = (retry: boolean) => void | boolean | Promise<void | boolean>;
const editors = new Set<Save>();
let listening = false;
let closing = false;

async function flushEditors(retry = false) {
  let saved = true;
  const patience = new Promise<false>(resolve => window.setTimeout(() => resolve(false), 10_000));
  for (const save of editors) {
    try {
      // Waiting for ever would leave the window stuck open; after ten seconds say it was not saved.
      if (await Promise.race([save(retry), patience]) === false) saved = false;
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

export function useWindowCloseSave(save: Save) {
  const current = useRef(save);
  current.current = save;
  useEffect(() => {
    if (!isTauri()) return;
    const flush = (retry: boolean) => current.current(retry);
    editors.add(flush);
    // Each Tauri close listener can destroy the window after its callback returns.
    // A single listener must wait for all mounted editors before allowing that.
    if (!listening) {
      listening = true;
      void getCurrentWindow().onCloseRequested(onClose).catch(error => {
        listening = false;
        console.error("Could not listen for window close requests", error);
      });
    }
    return () => { editors.delete(flush); };
  }, []);
}
