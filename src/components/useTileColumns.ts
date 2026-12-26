import { usePaneKeys } from "../windows/paneScope";
import { useEffect, useRef, useState } from "react";
import { nextColumns } from "../lib/spaceGroups";

const KEY = "folio.spaces.columns";
const read = () => {
  try {
    const saved = Number(localStorage.getItem(KEY));
    return Number.isInteger(saved) && saved >= 2 && saved <= 8 ? saved : null;
  } catch {
    return null;
  }
};

/** Ctrl and the wheel, or Ctrl with plus and minus, make the squares bigger or smaller. */
export function useTileColumns(grid: HTMLElement | null) {
  const ownsKeys = usePaneKeys();
  const [columns, setColumns] = useState<number | null>(read);
  const last = useRef(0);

  useEffect(() => {
    try {
      if (columns === null) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, String(columns));
    } catch {
      // The size then lasts only while the app is open.
    }
  }, [columns]);

  useEffect(() => {
    const page = grid?.closest<HTMLElement>(".library-scroll");
    if (!grid || !page) return;
    const step = (bigger: boolean) => {
      const now = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
      setColumns(nextColumns(now, bigger, grid.clientWidth));
    };
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      // Otherwise the whole window zooms.
      event.preventDefault();
      if (!event.deltaY || event.timeStamp - last.current < 120) return;
      last.current = event.timeStamp;
      step(event.deltaY < 0);
    };
    const keys = (event: KeyboardEvent) => {
      if (!ownsKeys(event)) return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey || document.querySelector("dialog[open]")) return;
      if (event.key === "=" || event.key === "+") step(true);
      else if (event.key === "-") step(false);
      else if (event.key === "0") setColumns(null);
      else return;
      event.preventDefault();
    };
    page.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("keydown", keys);
    return () => {
      page.removeEventListener("wheel", wheel);
      window.removeEventListener("keydown", keys);
    };
  }, [grid]);

  return columns;
}
