import { usePaneKeys } from "../windows/paneScope";
// Opens the whiteboard on top of the app. Anything can ask for it with the "marginant:board-open" event.
import { Suspense, lazy, useEffect, useState } from "react";

const Whiteboard = lazy(() => import("./Whiteboard").then(m => ({ default: m.Whiteboard })));

export const BOARD_OPEN = "marginant:board-open";
/** Which board to show: one by id, a new empty one, or (with nothing given) the last one used. */
export type BoardAsk = { id?: string; fresh?: boolean; /** also open the list of boards */ list?: boolean };
export const openBoard = (ask: BoardAsk = {}) => window.dispatchEvent(new CustomEvent<BoardAsk>(BOARD_OPEN, { detail: ask }));

export function BoardHost() {
  const ownsKeys = usePaneKeys();
  const [open, setOpen] = useState(false);
  const [round, setRound] = useState(0);
  const [ask, setAsk] = useState<BoardAsk>({});
  useEffect(() => {
    const show = (e: Event) => {
      // A board asked for by id, or a new one, replaces the whiteboard that is already showing.
      const next = (e as CustomEvent<BoardAsk | null>).detail ?? {};
      if (next.id || next.fresh || next.list) setRound(r => r + 1);
      setAsk(next);
      setOpen(true);
    };
    const key = (e: KeyboardEvent) => {
      if (!ownsKeys(e)) return;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "b") { e.preventDefault(); setAsk({}); setOpen(o => !o); }
    };
    window.addEventListener(BOARD_OPEN, show);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener(BOARD_OPEN, show); window.removeEventListener("keydown", key); };
  }, []);
  if (!open) return null;
  return <Suspense fallback={null}><Whiteboard key={round} ask={ask} onClose={() => setOpen(false)} /></Suspense>;
}
