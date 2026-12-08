// Phone access, on this computer: holds the keys, approves and removes phones, and sends the
// scrambled overview to your site while the app is open.
//
// Keys live in this app's own browser database. The signing key's private half and the
// overview key never leave this computer except sealed for a phone you approved.
import { useEffect, useSyncExternalStore } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { isPermissionGranted, sendNotification } from "@tauri-apps/plugin-notification";
import { loadCalendar } from "../calendar/calendarStore";
import { buildSnapshot } from "./phoneSnapshot";
import { makeDataKey, makeOwnerKey, pairingCode, randomId, seal, sealFor, sign, signedText, type PublicKey } from "./phoneCrypto";

const CONFIG_KEY = "marginant.phone.v1";
export const DEFAULT_SITE = "https://marginant.com";
const SYNC_MS = 2 * 60_000;
const DEVICES_MS = 15_000;

export type PhoneDevice = {
  id: string; name: string; ua: string; ip: string; status: "pending" | "approved";
  createdAt: number; lastSeen: number; pub: PublicKey;
  /** Worked out here from the phone's key, not taken from the server. */
  code: string;
};
type Config = { site: string; setUpAt: number };
type State = {
  config: Config | null; devices: PhoneDevice[]; lastSync: number | null;
  error: string; busy: boolean;
};

// ---------- A tiny store for the settings page ----------
let state: State = { config: readConfig(), devices: [], lastSync: null, error: "", busy: false };
const listeners = new Set<() => void>();
const setState = (patch: Partial<State>) => { state = { ...state, ...patch }; listeners.forEach(l => l()); };
export const subscribePhone = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const getPhoneState = () => state;
export const usePhoneState = () => useSyncExternalStore(subscribePhone, getPhoneState);

function readConfig(): Config | null {
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG_KEY) ?? "null") as Config | null;
    return c && typeof c.site === "string" ? c : null;
  } catch { return null; }
}
function writeConfig(c: Config | null) {
  try { if (c) localStorage.setItem(CONFIG_KEY, JSON.stringify(c)); else localStorage.removeItem(CONFIG_KEY); } catch { /* kept in memory */ }
  setState({ config: c });
}

// ---------- Keys in this app's browser database ----------
function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("marginant-phone", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("keys");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function keys<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | void): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction("keys", mode);
    const req = fn(tx.objectStore("keys"));
    tx.oncomplete = () => resolve((req ? req.result : undefined) as T);
    tx.onerror = () => reject(tx.error);
  });
}
const getKey = <T,>(k: string) => keys<T | undefined>("readonly", s => s.get(k));
const putKey = (k: string, v: unknown) => keys<void>("readwrite", s => { s.put(v, k); });
const clearKeys = () => keys<void>("readwrite", s => { s.clear(); });
type DataKey = { raw: Uint8Array<ArrayBuffer>; keyId: string };

// ---------- Signed requests ----------
async function signed<T>(method: string, path: string, body?: unknown): Promise<T> {
  const config = state.config;
  const owner = await getKey<CryptoKeyPair>("owner");
  if (!config || !owner) throw new Error("Phone access is not set up on this computer.");
  const text = body === undefined ? "" : JSON.stringify(body);
  const ts = Math.floor(Date.now() / 1000), nonce = randomId(18);
  const sig = await sign(owner.privateKey, await signedText(method, path, ts, nonce, text));
  const r = await fetch(config.site.replace(/\/$/, "") + path, {
    method, cache: "no-store",
    headers: { ...(text ? { "Content-Type": "application/json" } : {}), "X-MA-Time": String(ts), "X-MA-Nonce": nonce, "X-MA-Sig": sig },
    body: text || undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Your site answered ${r.status}.`);
  return data as T;
}

// ---------- Set-up ----------
export function makeSetupKey(): string { return randomId(32); }

export async function setUpPhoneAccess(site: string, setupKey: string, password: string) {
  const url = new URL(site);
  if (url.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(url.hostname)) throw new Error("The site address must start with https://");
  setState({ busy: true, error: "" });
  try {
    const { pair, pub } = await makeOwnerKey();
    const r = await fetch(`${url.origin}/api/v/setup`, {
      method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: setupKey.trim(), ownerPub: pub, password }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `Your site answered ${r.status}.`);
    await clearKeys();
    await putKey("owner", pair);
    await putKey("data", makeDataKey());
    writeConfig({ site: url.origin, setUpAt: Date.now() });
    lastSent = "";
    await syncNow();
    await refreshDevices();
  } finally { setState({ busy: false }); }
}

/** Forgets the keys on this computer. Phones stop getting updates; set up again to start fresh. */
export async function turnOffPhoneAccess() {
  await clearKeys();
  writeConfig(null);
  setState({ devices: [], lastSync: null, error: "" });
}

export async function changePhonePassword(password: string) {
  await signed("POST", "/api/v/password", { password });
}

// ---------- Devices ----------
let knownPending = new Set<string>();

export async function refreshDevices() {
  if (!state.config) return;
  try {
    const r = await signed<{ devices: Omit<PhoneDevice, "code">[] }>("GET", "/api/v/devices");
    const devices = await Promise.all(r.devices.map(async d => ({ ...d, code: await pairingCode(d.pub) })));
    const fresh = devices.filter(d => d.status === "pending" && !knownPending.has(d.id));
    knownPending = new Set(devices.filter(d => d.status === "pending").map(d => d.id));
    setState({ devices, error: "" });
    if (fresh.length && isTauri() && await isPermissionGranted().catch(() => false)) {
      for (const d of fresh) sendNotification({ title: "A device wants to see your overview", body: `${d.name} · code ${d.code.slice(0, 3)} ${d.code.slice(3)}. Approve it in Settings › Phone access.` });
    }
  } catch (e) {
    setState({ error: e instanceof Error ? e.message : String(e) });
  }
}

/** Approves a phone, but only when the code typed here is the code that phone shows. */
export async function approveDevice(id: string, typedCode: string) {
  const d = state.devices.find(x => x.id === id);
  const data = await getKey<DataKey>("data");
  if (!d || !data) throw new Error("That device is no longer waiting.");
  if (typedCode.replace(/\D/g, "") !== d.code) throw new Error("That code does not match. Look at the phone again.");
  await signed("POST", "/api/v/approve", { id, wrap: await sealFor(d.pub, data.raw, data.keyId) });
  await refreshDevices();
  await syncNow();
}

/**
 * Removes a device. After an approved device goes, the overview gets a new key, sealed again for
 * each device that stays, so the removed one cannot read anything sent from now on.
 */
export async function removeDevice(id: string) {
  // Work from a fresh list, so a device approved a moment ago is not left without the new key.
  await refreshDevices();
  const d = state.devices.find(x => x.id === id);
  if (d?.status === "approved") {
    const next = makeDataKey();
    const keep = state.devices.filter(x => x.status === "approved" && x.id !== id);
    const wraps: Record<string, unknown> = {};
    for (const k of keep) wraps[k.id] = await sealFor(k.pub, next.raw, next.keyId);
    const sealed = await seal(next.raw, next.keyId, JSON.stringify(await snapshotNow()));
    await signed("PUT", "/api/v/upload", { ...sealed, wraps });
    await putKey("data", next);
  }
  await signed("POST", "/api/v/remove", { id });
  await refreshDevices();
}

// ---------- Sending the overview ----------
let lastSent = "";

async function snapshotNow() {
  const doc = await loadCalendar();
  let focus = null;
  try { focus = JSON.parse(localStorage.getItem("marginant.focus.v1") ?? "null"); } catch { /* none */ }
  return buildSnapshot(doc, focus, new Date());
}

export async function syncNow(force = false) {
  if (!state.config) return;
  const data = await getKey<DataKey>("data");
  if (!data) return;
  try {
    const snap = await snapshotNow();
    // Only send when something changed (the time stamp aside), or at least every half hour.
    const sameAs = JSON.stringify({ ...snap, at: 0 }) + data.keyId;
    if (!force && sameAs === lastSent && state.lastSync && Date.now() - state.lastSync < 30 * 60_000) return;
    await signed("PUT", "/api/v/upload", await seal(data.raw, data.keyId, JSON.stringify(snap)));
    lastSent = sameAs;
    setState({ lastSync: Date.now(), error: "" });
  } catch (e) {
    setState({ error: e instanceof Error ? e.message : String(e) });
  }
}

/** Mounted once for the whole app: keeps the overview fresh and watches for phones waiting. */
export function usePhoneSync() {
  const configured = !!usePhoneState().config;
  useEffect(() => {
    if (!configured) return;
    void syncNow();
    void refreshDevices();
    const a = window.setInterval(() => void syncNow(), SYNC_MS);
    const b = window.setInterval(() => { if (document.visibilityState === "visible" || knownPending.size) void refreshDevices(); }, DEVICES_MS);
    return () => { window.clearInterval(a); window.clearInterval(b); };
  }, [configured]);
}
