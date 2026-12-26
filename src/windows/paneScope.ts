import { createContext, useCallback, useContext } from "react";

// Window-wide listeners must not steal keys from an editor in another pane.
// The context also follows React portals such as dialogs and book controls.
export const PaneId = createContext("main");
export function usePaneKeys() {
  const id = useContext(PaneId);
  return useCallback(
    (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(".win-caption, .win-snap, .desk-picker, .desk-title, .desk-divider") ||
        document.querySelector(".win-snap, .pane-menu, .desk-picker.is-overlay") ||
        document.documentElement.dataset.deskDrag
      )
        return false;
      const pane =
        target?.closest<HTMLElement>("[data-pane]") ??
        document.querySelector<HTMLElement>("[data-pane][data-current]");
      return !pane || pane.dataset.pane === id;
    },
    [id],
  );
}
