// Small named stores for settings and templates. In the desktop app they live in the data folder, with the notes;
// in a plain browser they fall back to local storage.
import { invoke, isTauri } from "@tauri-apps/api/core";

const prefix = "marginant.store.";

export async function readStore(name: string): Promise<string | null> {
  try {
    if (isTauri()) return await invoke<string | null>("read_store", { name });
    return localStorage.getItem(prefix + name);
  } catch { return null; }
}

export async function writeStore(name: string, text: string): Promise<void> {
  if (isTauri()) { await invoke("write_store", { name, text }); return; }
  try { localStorage.setItem(prefix + name, text); } catch { /* not saved */ }
}

/** Encrypts a secret so only this computer account can read it back (a plain encoding in a browser). */
export async function protectSecret(plain: string): Promise<string> {
  if (!plain) return "";
  if (isTauri()) return invoke<string>("protect_secret", { plain });
  return `b64:${btoa(unescape(encodeURIComponent(plain)))}`;
}

export async function unprotectSecret(blob: string): Promise<string> {
  if (!blob) return "";
  if (blob.startsWith("b64:")) { try { return decodeURIComponent(escape(atob(blob.slice(4)))); } catch { return ""; } }
  if (isTauri()) { try { return await invoke<string>("unprotect_secret", { blob }); } catch { return ""; } }
  return "";
}

/** Runs saves one after another, so a slow write can never land after a newer one. */
export function serial() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T,>(job: () => Promise<T>): Promise<T> => {
    const next = tail.then(job, job);
    tail = next.catch(() => undefined);
    return next;
  };
}
