import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { stageCoverFile } from "../lib/api";
import { clipboardCover } from "../lib/coverFrame";
import type { ImportedMedia, Space } from "../types";
import { reason, stagePasted } from "./coverStaging";

interface Options {
  spaces: Space[];
  onCover: (space: Space, cover: ImportedMedia) => Promise<void>;
  onError: (message: string) => void;
}

/** A picture or clip dropped on a square, or pasted while pointing at it, becomes its cover. */
export function useCoverDrop(grid: HTMLElement | null, options: Options) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dropId, setDropId] = useState<string | null>(null);
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    if (!grid) return;
    // A box that is open takes pastes and drops itself.
    const covered = () => document.querySelector("dialog[open]") !== null;
    const squareOf = (element: Element | null | undefined) => {
      const square = element?.closest<HTMLElement>("[data-space-id]");
      return square && grid.contains(square) ? square.dataset.spaceId! : null;
    };

    async function apply(id: string, copy: () => Promise<ImportedMedia>) {
      const space = latest.current.spaces.find((s) => s.id === id);
      if (!space) return;
      setBusyId(id);
      try {
        await latest.current.onCover(space, await copy());
      } catch (error) {
        latest.current.onError(reason(error));
      } finally {
        setBusyId(null);
      }
    }

    const paste = (event: ClipboardEvent) => {
      const data = event.clipboardData;
      if (!data || covered() || (event.target as Element | null)?.closest?.("input, textarea, [contenteditable=true]")) return;
      const id = squareOf(grid.querySelector("[data-space-id]:hover")) ?? squareOf(document.activeElement);
      if (!id) return;
      const found = clipboardCover({ files: Array.from(data.files), html: data.getData("text/html"), text: data.getData("text/plain") });
      if (!found) return;
      event.preventDefault();
      void apply(id, () => stagePasted(found));
    };
    window.addEventListener("paste", paste);

    let stop: (() => void) | undefined;
    let gone = false;
    if (isTauri()) {
      void getCurrentWebview().onDragDropEvent(({ payload }) => {
        if (payload.type === "leave" || covered()) {
          setDropId(null);
          return;
        }
        // The system reports screen pixels; the page measures in its own.
        const { x, y } = payload.position;
        const id = squareOf(document.elementFromPoint(x / window.devicePixelRatio, y / window.devicePixelRatio));
        if (payload.type === "drop") {
          setDropId(null);
          const path = payload.paths[0];
          if (id && path) void apply(id, () => stageCoverFile(path));
        } else {
          setDropId(id);
        }
      }).then((unlisten) => (gone ? unlisten() : (stop = unlisten)));
    }
    return () => {
      gone = true;
      stop?.();
      window.removeEventListener("paste", paste);
    };
  }, [grid]);

  return { busyId, dropId };
}
