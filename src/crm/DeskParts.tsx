import { invoke, isTauri } from "@tauri-apps/api/core";
import type { CrmActivity, CrmDoc } from "./crmModel";
import { phoneDigits, stageUpdate } from "./deskModel";

export type Notify = (text: string) => void;
export const quoteURL = "https://northfrontierstudio.com/quote";

export async function copyText(value: string, notify: Notify) {
  try { await navigator.clipboard.writeText(value); notify("Copied"); }
  catch { notify("Couldn’t copy. Select the text and copy it yourself."); }
}

export async function openLink(url: string, notify: Notify) {
  try {
    if (!url) throw Error();
    if (isTauri()) await invoke("open_external_url", { url });
    else window.open(url, "_blank", "noopener,noreferrer");
  } catch { notify("Couldn’t open the browser. Copy the address instead."); }
}

export async function callNumber(phone: string, notify: Notify) {
  const number = phoneDigits(phone);
  if (!number) return;
  if (!isTauri()) { window.location.href = "tel:" + number; return; }
  try { await invoke("studio_call", { number }); }
  catch { notify("No calling app found. Copy the number instead."); }
}

/** Ticks a planned step off, or puts a finished one back. A first call or email moves a new enquiry to "Talking". */
export function setDone(doc: CrmDoc, a: CrmActivity): CrmDoc {
  const completed = a.status !== "completed";
  const contact = completed && a.relatedType === "lead" && a.relatedId && (a.kind === "call" || a.kind === "email")
    && doc.leads.some(l => l.id === a.relatedId && l.status === "new");
  return {
    ...(contact ? stageUpdate(doc, a.relatedId!, "in-process") : doc),
    activities: doc.activities.map(t => t.id === a.id
      ? { ...t, status: completed ? "completed" : "planned", completedAt: completed ? new Date().toISOString() : undefined }
      : t),
  };
}
