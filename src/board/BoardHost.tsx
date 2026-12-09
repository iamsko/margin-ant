// Opens the whiteboard on top of the app. Anything can ask for it with the "marginant:board-open" event.
import { Suspense, lazy, useEffect, useState } from "react";

const Whiteboard = lazy(() => import("./Whiteboard").then(m => ({ default: m.Whiteboard })));

export const BOARD_OPEN = "marginant:board-open";
export const openBoard = () => window.dispatchEvent(new CustomEvent(BOARD_OPEN));

export function BoardHost() {
  const [open, setOpen] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    const show = (e: Event) => {
      // A board asked for by id is opened fresh, even when the whiteboard is already showing.
      const id = (e as CustomEvent<{ id?: string }>).detail?.id;
      if (id) { try { localStorage.setItem("marginant.board.last", id); } catch { /* not remembered */ } setRound(r => r + 1); }
      setOpen(true);
    };
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "b") { e.preventDefault(); setOpen(o => !o); }
    };
    window.addEventListener(BOARD_OPEN, show);
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener(BOARD_OPEN, show); window.removeEventListener("keydown", key); };
  }, []);
  if (!open) return null;
  return <Suspense fallback={null}><Whiteboard key={round} onClose={() => setOpen(false)} /></Suspense>;
}
