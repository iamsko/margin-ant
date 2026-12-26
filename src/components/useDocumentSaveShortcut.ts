import { usePaneKeys } from "../windows/paneScope";
import { useEffect } from "react";

/** Only the mounted note or dated journal registers a save action. */
export function useDocumentSaveShortcut(save: () => void, hasDocument: boolean) {
  const ownsKeys = usePaneKeys();
  useEffect(() => {
    if (!hasDocument) return;
    const onKey = (event: KeyboardEvent) => {
      if (!ownsKeys(event)) return;
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey ||
          !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      if (event.repeat || document.querySelector("dialog[open], [aria-modal='true']")) return;
      save();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save, hasDocument]);
}
