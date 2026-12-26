import { useCallback, useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { CrmDoc } from "./crmModel";
import { watchStudioInbox, type StudioEvent, type StudioState } from "./studioFeed";

const labels: Record<StudioState["status"], string> = {
  connecting: "Connecting",
  live: "Live",
  offline: "Offline · retrying",
  local: "Local only",
  unsaved: "Save pending",
};

export function useStudioFeed(
  doc: CrmDoc | null,
  update: (change: (doc: CrmDoc) => CrmDoc) => void,
  flush: () => Promise<boolean>,
) {
  const ready = Boolean(doc) && isTauri();
  const [state, setState] = useState<StudioState>(() => ({
    status: isTauri() ? "connecting" : "local", lastChecked: null, syncing: false, latest: null,
  }));
  const cursor = useRef(doc?.studioCursor ?? 0);
  const watcher = useRef<ReturnType<typeof watchStudioInbox> | null>(null);
  const refresh = useCallback(() => watcher.current?.refresh(), []);

  useEffect(() => { cursor.current = doc?.studioCursor ?? 0; }, [doc?.studioCursor]);
  useEffect(() => {
    if (!ready) return;
    const feed = watchStudioInbox({
      cursor: () => cursor.current,
      pull: after => invoke<StudioEvent[]>("studio_inbox", { after }),
      update: change => update(current => {
        const next = change(current);
        cursor.current = next.studioCursor ?? 0;
        return next;
      }),
      flush,
      hidden: () => document.hidden,
      publish: patch => setState(prev => ({ ...prev, ...patch })),
    });
    watcher.current = feed;
    document.addEventListener("visibilitychange", feed.visibilityChanged);
    window.addEventListener("focus", feed.refresh);
    window.addEventListener("online", feed.refresh);
    return () => {
      watcher.current = null;
      feed.stop();
      document.removeEventListener("visibilitychange", feed.visibilityChanged);
      window.removeEventListener("focus", feed.refresh);
      window.removeEventListener("online", feed.refresh);
    };
  }, [ready, update, flush]);

  return { ...state, label: labels[state.status], refresh };
}
