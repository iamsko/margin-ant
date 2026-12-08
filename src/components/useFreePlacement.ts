import { useEffect, useRef, useState } from "react";
import { BASE_X, MAX_VOID, SLACK } from "./noteListModel";

const CONTROLS = "button, input, select, textarea, a, [data-no-reorder]";

/** Press a note with the mouse and pull: it follows the pointer anywhere in the list and stays where it is dropped. */
export function useFreePlacement(onDrop: (id: string, x: number, y: number) => void) {
  const [list, listRef] = useState<HTMLDivElement | null>(null);
  const drop = useRef(onDrop);
  drop.current = onDrop;

  useEffect(() => {
    if (!list) return;
    const ac = new AbortController();
    const { signal } = ac;
    let st: { row: HTMLElement; id: string; sx: number; sy: number; ox: number; oy: number; scroll: number; maxY: number; moved: boolean; x: number; y: number; pid: number } | null = null;
    let block = false;
    let frame = 0;
    let pointerY = 0;

    const place = (clientX: number, clientY: number) => {
      if (!st) return;
      st.x = Math.round(Math.min(SLACK, Math.max(-SLACK, st.ox + clientX - st.sx)));
      st.y = Math.round(Math.min(st.maxY, Math.max(0, st.oy + clientY - st.sy + (list.scrollTop - st.scroll))));
      st.row.style.left = BASE_X + st.x + "px";
      st.row.style.top = st.y + "px";
    };
    const autoScroll = () => {
      if (!st?.moved) return;
      const box = list.getBoundingClientRect();
      const edge = 48;
      const up = Math.max(0, (edge - (pointerY - box.top)) / edge);
      const down = Math.max(0, (edge - (box.bottom - pointerY)) / edge);
      if (up || down) { list.scrollTop += Math.sign(down - up) * Math.ceil(14 * Math.max(up, down)); place(st.sx + (st.x - st.ox), pointerY); }
      frame = requestAnimationFrame(autoScroll);
    };
    // Hand the drop over after putting the row back where React last drew it, so the saved (possibly adjusted) spot is what shows.
    const hand = (done: NonNullable<typeof st>) => {
      done.row.style.left = BASE_X + done.ox + "px";
      done.row.style.top = done.oy + "px";
      drop.current(done.id, done.x, done.y);
    };
    const end = () => {
      cancelAnimationFrame(frame);
      if (st) delete st.row.dataset.freeLifted;
      delete list.dataset.freeDragging;
      st = null;
    };

    list.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.pointerType !== "mouse") return;
      block = false;
      const target = e.target instanceof Element ? e.target : null;
      const row = target?.closest<HTMLElement>("[data-free-note]");
      if (!row || target?.closest(CONTROLS)) return;
      st = { row, id: row.dataset.freeNote!, sx: e.clientX, sy: e.clientY, ox: (parseFloat(row.style.left) || BASE_X) - BASE_X, oy: parseFloat(row.style.top) || 0,
        scroll: list.scrollTop,
        // Never further than MAX_VOID below the lowest other note.
        maxY: Math.max(0, ...Array.from(list.querySelectorAll<HTMLElement>("[data-free-note]")).filter((r) => r !== row).map((r) => r.offsetTop)) + MAX_VOID, moved: false, x: 0, y: 0, pid: e.pointerId };
    }, { signal });
    window.addEventListener("pointermove", (e) => {
      if (!st || e.pointerId !== st.pid) return;
      // The button was let go outside the window: finish the drop here instead of leaving the note stuck to the pointer.
      if (e.buttons === 0) { const done = st; end(); if (done.moved) { block = true; hand(done); } return; }
      pointerY = e.clientY;
      if (!st.moved) {
        if (Math.hypot(e.clientX - st.sx, e.clientY - st.sy) < 5) return;
        st.moved = true;
        st.row.dataset.freeLifted = "";
        list.dataset.freeDragging = "";
        window.getSelection()?.removeAllRanges();
        frame = requestAnimationFrame(autoScroll);
      }
      place(e.clientX, e.clientY);
    }, { signal });
    window.addEventListener("pointerup", (e) => {
      if (!st || e.pointerId !== st.pid) return;
      const done = st;
      end();
      if (done.moved) { block = true; hand(done); }
    }, { signal });
    window.addEventListener("pointercancel", end, { signal });
    window.addEventListener("blur", end, { signal });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && st?.moved) { st.row.style.left = BASE_X + st.ox + "px"; st.row.style.top = st.oy + "px"; end(); }
    }, { capture: true, signal });
    list.addEventListener("click", (e) => {
      if (block) { e.preventDefault(); e.stopImmediatePropagation(); block = false; }
    }, { capture: true, signal });
    list.addEventListener("dragstart", (e) => e.preventDefault(), { signal });
    return () => { ac.abort(); end(); };
  }, [list]);

  return { listRef };
}
