// The AI settings, kept in the data folder with the API keys encrypted. Read once at start, then used from memory.
import { PROVIDERS, readSettings, type AgentSettings } from "./agentModel";
import { protectSecret, readStore, serial, unprotectSecret, writeStore } from "../lib/store";

const NAME = "agent-settings";
const OLD_KEY = "marginant.agent.settings.v1";
const queue = serial();
let cache: AgentSettings = readSettings(null);

export const getAgentSettings = () => cache;
const subscribers = new Set<() => void>();
const CHANGED = "marginant.agent.changed";
let version = 0;
export function subscribeAgentSettings(callback: () => void) {
  subscribers.add(callback);
  return () => { subscribers.delete(callback); };
}
function publish(next: AgentSettings) {
  cache = next;
  subscribers.forEach(callback => callback());
}

// Detached editors share the encrypted store. Signal changes without putting
// credentials, models or prompts in the cross-window notification.
if (typeof window !== "undefined") window.addEventListener("storage", event => {
  if (event.key !== CHANGED) return;
  const expected = ++version;
  void queue(async () => {
    const raw = await readStore(NAME);
    if (!raw) return;
    const updated = await openSettings(raw);
    if (expected === version) publish(updated);
  }).catch(() => undefined);
});

/** What is written to disk: the settings with each key replaced by its encrypted form. */
export async function sealSettings(s: AgentSettings): Promise<string> {
  const keys: Record<string, string> = {};
  for (const p of PROVIDERS) keys[p.id] = s.keys[p.id] ? await protectSecret(s.keys[p.id]) : "";
  return JSON.stringify({ ...s, keys });
}

/** The reverse: reads the stored text and opens each encrypted key. */
export async function openSettings(raw: string | null): Promise<AgentSettings> {
  if (!raw) return readSettings(null);
  let data: { keys?: Record<string, unknown> } | null = null;
  try { data = JSON.parse(raw); } catch { return readSettings(null); }
  if (data?.keys && typeof data.keys === "object") {
    for (const p of PROVIDERS) {
      const v = data.keys[p.id];
      if (typeof v === "string" && /^(dpapi|b64):/.test(v)) data.keys[p.id] = await unprotectSecret(v);
    }
  }
  return readSettings(JSON.stringify(data));
}

/** Loads the saved settings. Keys saved in the old unencrypted place are moved into the encrypted store. */
export async function primeAgentSettings(): Promise<void> {
  try {
    const stored = await readStore(NAME);
    if (stored) { cache = await openSettings(stored); return; }
    const old = localStorage.getItem(OLD_KEY);
    if (old) {
      cache = readSettings(old);
      await writeStore(NAME, await sealSettings(cache));
      localStorage.removeItem(OLD_KEY);
    }
  } catch { /* keep the defaults */ }
}

export function saveAgentSettings(next: AgentSettings): void {
  ++version;
  publish(next);
  void queue(async () => {
    await writeStore(NAME, await sealSettings(next));
    try { localStorage.setItem(CHANGED, crypto.randomUUID()); } catch { /* storage restricted */ }
  }).catch(() => undefined);
}
