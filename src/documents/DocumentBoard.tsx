import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Highlighter } from "lucide-react";
import { registerWindowSave, useWindowCloseSave } from "../lib/windowCloseSave";
import { Workspace, type WorkspaceApi } from "../sidekick/Workspace";
import { readSidekick, type Item, type SidekickDoc } from "../sidekick/sidekickModel";
import "../sidekick/sidekick.css";
import "./DocumentBoard.css";

type Excerpt = { text: string; title: string };
type Props = {
  kind: "pdf" | "writer";
  read: () => Promise<{ title: string; selection?: string; page?: number }>;
  onAsk: (text: string) => void;
  incoming?: Excerpt | null;
  onConsumed: () => void;
};

// Workspace updates immutably. Keep remote additions and apply only the fields
// changed here, so moving a card in one window preserves edits made in another.
function mergeRows<T extends { id: string }>(before: T[], local: T[], latest: T[]) {
  if (before === local) return latest;
  const old = new Map(before.map(row => [row.id, row]));
  const rows = new Map(latest.map(row => [row.id, row]));
  for (const row of local) {
    const prior = old.get(row.id);
    old.delete(row.id);
    if (prior === row) continue;
    const remote = rows.get(row.id);
    if (!prior || !remote) rows.set(row.id, row);
    else {
      const merged = { ...remote };
      for (const key of Object.keys(row) as (keyof T)[]) if (prior[key] !== row[key]) merged[key] = row[key];
      rows.set(row.id, merged);
    }
  }
  for (const id of old.keys()) rows.delete(id);
  return Array.from(rows.values());
}

function merge(base: SidekickDoc, local: SidekickDoc, latest: SidekickDoc): SidekickDoc {
  const items = mergeRows(base.items, local.items, latest.items);
  const ids = new Set(items.map(i => i.id));
  return {
    version: 2, items,
    links: mergeRows(base.links, local.links, latest.links).filter(l => ids.has(l.from) && ids.has(l.to)),
    ink: mergeRows(base.ink, local.ink, latest.ink),
    view: local.view === base.view ? latest.view : local.view,
  };
}

// One store per room in this WebView. Other windows receive invalidations only.
function makeBoard(noteId: string) {
  const key = "marginant.sidekick." + noteId;
  const listeners = new Set<() => void>();
  let base: SidekickDoc | null = null;
  let state: { doc: SidekickDoc | null; error: string } = { doc: null, error: "" };
  let channel: BroadcastChannel | undefined;
  let saving: Promise<boolean> | undefined;
  let unregister: (() => void) | undefined;
  let revision = 0, timer = 0;
  const load = async () => readSidekick(isTauri()
    ? await invoke<unknown>("get_sidekick", { noteId })
    : JSON.parse(localStorage.getItem(key) ?? "null"));
  function publish(doc: SidekickDoc | null, error = "") {
    state = { doc, error };
    listeners.forEach(fn => fn());
  }
  async function refresh() {
    if (state.doc !== base) return;
    const id = ++revision;
    try {
      const doc = await load();
      if (id === revision) { base = doc; publish(doc); }
    } catch {
      if (id === revision) publish(state.doc, "Couldn’t load this board.");
    }
  }
  async function write() {
    const next = state.doc;
    if (!base || !next || next === base) return;
    const document = merge(base, next, await load());
    if (isTauri()) await invoke("save_sidekick", { noteId, document });
    else localStorage.setItem(key, JSON.stringify(document));
    base = document;
    publish(state.doc === next ? document : merge(next, state.doc!, document));
    channel?.postMessage("saved");
  }
  async function drain() {
    try {
      while (state.doc !== base) {
        if (navigator.locks) await navigator.locks.request(key, write);
        else await write();
      }
      unregister?.();
      unregister = undefined;
      return true;
    } catch {
      publish(state.doc, "Board changes haven’t been saved.");
      return false;
    }
  }
  function flush() {
    window.clearTimeout(timer);
    if (state.doc === base) return Promise.resolve(true);
    return saving ??= drain().finally(() => { saving = undefined; });
  }
  function subscribe(fn: () => void) {
    listeners.add(fn);
    if (listeners.size === 1) {
      if (!channel && typeof BroadcastChannel !== "undefined") {
        channel = new BroadcastChannel(key);
        channel.onmessage = refresh;
      }
      void refresh();
    }
    return () => {
      listeners.delete(fn);
      if (listeners.size) return;
      ++revision;
      // Switching Sidekick tabs can unmount the board before the native window closes.
      if (state.doc !== base) unregister ??= registerWindowSave(noteId, flush);
      void flush().then(() => {
        if (!listeners.size) { channel?.close(); channel = undefined; }
      });
    };
  }
  function update(next: SidekickDoc) {
    ++revision;
    publish(next);
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void flush(), 350);
  }
  return { noteId, subscribe, get: () => state, update, flush, retry: () => state.doc === base ? refresh() : flush() };
}

const boards = { pdf: makeBoard("room:pdf"), writer: makeBoard("room:writer") };

export function DocumentBoard({ kind, read, onAsk, incoming, onConsumed }: Props) {
  const board = boards[kind];
  const { doc, error } = useSyncExternalStore(board.subscribe, board.get);
  useWindowCloseSave(board.flush);
  const workspace = useRef<WorkspaceApi | null>(null);
  const host = useRef<HTMLElement>(null);
  const consumed = useRef<Excerpt | null>(null);
  const [hint, setHint] = useState("");
  const [reading, setReading] = useState(false);
  const label = kind === "pdf" ? "PDF board" : "Writer board";

  const add = useCallback(({ text, title }: Excerpt) => {
    const latest = board.get().doc;
    const api = workspace.current;
    const bounds = host.current?.querySelector(".sk-space")?.getBoundingClientRect();
    if (!latest || !api || !bounds || !text.trim()) return;
    // Stack passages below existing work instead of obscuring the previous clip.
    const start = api.toBoard({ x: bounds.left + 22, y: bounds.top + 22 });
    const end = api.toBoard({ x: bounds.right - 22, y: bounds.bottom - 70 });
    const w = Math.max(120, Math.min(300, Math.round(end.x - start.x)));
    const x = Math.round(api.centre().x - w / 2);
    let y = Math.round(start.y);
    const lines = text.split("\n").reduce((n, line) => n + 1 + Math.floor(line.length * 9 / w), 0);
    for (const i of [...latest.items].sort((a, b) => a.y - b.y)) {
      if (i.y > y + lines * 32 + 48) break;
      if (i.x + i.w < x || i.x > x + w) continue;
      const box = api.screenBox(i.id);
      if (box && box.bottom > bounds.top) y = Math.max(y, Math.round(api.toBoard({ x: 0, y: box.bottom }).y + 24));
    }
    const item: Item = {
      kind: "excerpt", id: crypto.randomUUID(), text: text.trim(), tone: "amber",
      x, y, w,
      source: { noteId: board.noteId, title },
    };
    board.update({ ...latest, items: [...latest.items, item] });
    setHint(y >= end.y ? "Clipped below. Use Show everything to see the whole board." : "");
  }, [board]);
  useEffect(() => {
    if (!incoming) { consumed.current = null; return; }
    if (!doc || consumed.current === incoming) return;
    consumed.current = incoming;
    add(incoming);
    onConsumed();
  }, [doc, incoming, add, onConsumed]);

  async function clip() {
    setReading(true);
    try {
      const { selection, title, page } = await read();
      if (!host.current) return;
      if (selection?.trim()) add({ text: selection, title: (title || label) + (page ? " · p. " + page : "") });
      else {
        setHint("Select words in the document first, or paste text here.");
        host.current.querySelector<HTMLElement>(".sk-space")?.focus();
      }
    } catch (err) {
      setHint(err instanceof Error ? err.message : "Couldn’t read the selection. Copy and paste it here.");
      host.current?.querySelector<HTMLElement>(".sk-space")?.focus();
    }
    finally { setReading(false); }
  }

  return (
    <section ref={host} className="document-board" aria-label={label} onPasteCapture={() => setHint("")}>
      <div className="document-board-tools">
        <strong title="Shared by all files in this room">{label}</strong>
        <button type="button" disabled={!doc || reading} onMouseDown={e => e.preventDefault()} onClick={clip}>
          <Highlighter size={14} /> {reading ? "Clipping…" : "Clip selection"}
        </button>
      </div>
      {error ? <div role="alert">{error} <button type="button" onClick={() => void board.retry()}>Retry</button></div>
        : hint && <div role="status">{hint}</div>}
      {doc ? <Workspace key={kind} doc={doc} apiRef={workspace} onChange={board.update}
        findLabel="Use in Ask" onFind={item => onAsk(item.text)} />
        : !error && <p className="sidekick-loading">Opening board…</p>}
    </section>
  );
}
