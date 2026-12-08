import { useEffect, useRef, useState } from "react";
import { spaceFor } from "./noteListModel";
import "../styles/note-reorder.css";

type MoveNote = (noteId: string, targetId: string, after: boolean) => void | Promise<void>;
type Placement = { row: HTMLElement; after: boolean; space: number };
type SpaceNote = (noteId: string, px: number) => void;
type Hold = {
  source: HTMLElement;
  pointerId: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  grab: number;
  height: number;
  timer: number;
  ghost: HTMLElement | null;
  placement: Placement | null;
};

const ROW = "[data-reorder-note]";
const CONTROLS = "button, input, select, textarea, a, [contenteditable=true], [role=menuitem], [data-no-reorder]";
const HOLD_MS = 300;

export function useNoteReorder(onMove: MoveNote, onSpace?: SpaceNote) {
  const [list, listRef] = useState<HTMLDivElement | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const move = useRef(onMove);
  move.current = onMove;
  const spacer = useRef(onSpace);
  spacer.current = onSpace;

  useEffect(() => {
    if (!list) return;
    let hold: Hold | null = null;
    let frame = 0;
    let blockClick = false;
    let saving = false;
    const listeners = new AbortController();
    const { signal } = listeners;
    const rows = () => Array.from(list.querySelectorAll<HTMLElement>(ROW));
    const name = (el: HTMLElement) => el.dataset.reorderTitle || "Untitled note";

    function applyPlacement(next: Placement | null) {
      if (!hold) return;
      const prev = hold.placement;
      if (prev?.row === next?.row && prev?.after === next?.after) {
        // Same slot, but the cursor may have moved further out: keep the latest space.
        if (next) hold.placement = next;
        return;
      }
      if (prev) delete prev.row.dataset.noteDrop;
      if (next) next.row.dataset.noteDrop = next.after ? "after" : "before";
      hold.placement = next;
    }

    function endHold() {
      const state = hold;
      if (!state) return;
      applyPlacement(null);
      hold = null;
      window.clearTimeout(state.timer);
      window.cancelAnimationFrame(frame);
      state.ghost?.remove();
      delete state.source.dataset.noteLifted;
      delete list!.dataset.noteDragging;
      if (list!.hasPointerCapture?.(state.pointerId)) list!.releasePointerCapture(state.pointerId);
    }

    async function commit(source: HTMLElement, target: Placement, keyboard: boolean) {
      if (saving) return;
      const id = source.dataset.reorderNote!;
      if (source === target.row) { spacer.current?.(id, target.space); return; }
      saving = true;
      const label = name(source) + " moved " + (target.after ? "after " : "before ") + name(target.row) + ".";
      try {
        await move.current(id, target.row.dataset.reorderNote!, target.after);
        if (signal.aborted) return;
        // Dropped below a note: the space sits above the moved note. Dropped above one: it sits above that note.
        if (target.after) spacer.current?.(id, target.space);
        else { spacer.current?.(id, 0); spacer.current?.(target.row.dataset.reorderNote!, target.space); }
        setAnnouncement(label);
        if (keyboard) window.requestAnimationFrame(() => {
          if (!list!.isConnected) return;
          const row = rows().find((item) => item.dataset.reorderNote === id);
          if (document.activeElement === document.body || document.activeElement === source) {
            row?.focus({ preventScroll: true });
            row?.scrollIntoView?.({ block: "nearest" });
          }
        });
      } catch (error) {
        if (!signal.aborted) setAnnouncement(error instanceof Error ? error.message : "Could not reorder the note.");
      } finally {
        saving = false;
      }
    }

    function locate(y: number): Placement | null {
      if (!hold) return null;
      let closest: Placement | null = null;
      let distance = Infinity;
      for (const row of rows()) {
        const rect = row.getBoundingClientRect();
        if (y >= rect.top && y <= rect.bottom) {
          return row === hold.source ? null : { row, after: y >= (rect.top + rect.bottom) / 2, space: 0 };
        }
        const after = y > rect.bottom;
        const gap = after ? y - rect.bottom : rect.top - y;
        if (gap < distance) {
          distance = gap;
          // Measure from where the note itself would sit, not from the pointer, so it lands where it was put down.
          const top = y - hold.grab;
          closest = { row, after, space: spaceFor(after ? top : top + hold.height, rect, after) };
        }
      }
      return closest;
    }

    function updateDrag(scroll: boolean) {
      if (!hold?.ghost) return;
      if (!list!.contains(hold.source)) { endHold(); return; }
      const box = list!.getBoundingClientRect();
      const { x, y } = hold;
      hold.ghost.style.transform = `translate(${Math.round(Math.min(box.right - hold.ghost.offsetWidth, Math.max(box.left, x + 9)))}px, ${Math.round(y + 12)}px)`;
      const inside = x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
      if (scroll && inside) {
        const edge = Math.min(48, box.height / 4);
        const top = Math.max(0, (edge - (y - box.top)) / edge);
        const bottom = Math.max(0, (edge - (box.bottom - y)) / edge);
        if (top || bottom) list!.scrollTop += Math.sign(bottom - top) * Math.ceil(12 * Math.max(top, bottom));
      }
      applyPlacement(inside ? locate(y) : null);
    }

    function animate() {
      if (!hold?.ghost) return;
      updateDrag(true);
      if (hold) frame = window.requestAnimationFrame(animate);
    }

    function lift() {
      if (!hold || !hold.source.isConnected) { endHold(); return; }
      blockClick = true;
      const ghost = document.createElement("div");
      ghost.className = "note-reorder-ghost";
      ghost.setAttribute("aria-hidden", "true");
      ghost.textContent = name(hold.source);
      ghost.style.maxWidth = Math.max(70, list!.clientWidth - 12) + "px";
      document.body.append(ghost);
      hold.ghost = ghost;
      hold.source.dataset.noteLifted = "";
      list!.dataset.noteDragging = "";
      // A touch may already be captured implicitly by a descendant.
      try { list!.setPointerCapture?.(hold.pointerId); } catch { /* window listeners still receive the stream */ }
      animate();
    }

    function down(e: PointerEvent) {
      if (e.button !== 0 || e.isPrimary === false) return;
      blockClick = false;
      endHold();
      const target = e.target instanceof Element ? e.target : null;
      const row = target?.closest<HTMLElement>(ROW);
      if (saving || !row || !list!.contains(row) || target?.closest(CONTROLS) || rows().length < 2) return;
      hold = { source: row, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, grab: e.clientY - row.getBoundingClientRect().top, height: row.getBoundingClientRect().height,
        x: e.clientX, y: e.clientY, timer: window.setTimeout(lift, HOLD_MS), ghost: null, placement: null };
    }

    function pointerMove(e: PointerEvent) {
      if (!hold || e.pointerId !== hold.pointerId) return;
      hold.x = e.clientX;
      hold.y = e.clientY;
      if (!hold.ghost && Math.hypot(hold.x - hold.startX, hold.y - hold.startY) > 5) {
        blockClick = true;
        // A mouse that is pressed and pulled picks the note up at once; touch keeps waiting, so a swipe still scrolls.
        if (e.pointerType === "mouse") { window.clearTimeout(hold.timer); lift(); }
        else endHold();
      }
    }

    function up(e: PointerEvent) {
      if (!hold || e.pointerId !== hold.pointerId) return;
      hold.x = e.clientX;
      hold.y = e.clientY;
      updateDrag(false);
      const release = hold;
      const placement = release?.placement;
      endHold();
      if (placement && release) void commit(release.source, placement, false);
    }

    function key(e: KeyboardEvent) {
      if (e.key === "Escape" && hold) { e.preventDefault(); endHold(); return; }
      if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
      const row = e.target;
      if (!(row instanceof HTMLElement) || !row.matches(ROW) || !list!.contains(row)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat || saving) return;
      endHold();
      const ordered = rows();
      const after = e.key === "ArrowDown";
      const target = ordered[ordered.indexOf(row) + (after ? 1 : -1)];
      if (target) void commit(row, { row: target, after, space: 0 }, true);
    }

    list.addEventListener("pointerdown", down, { signal });
    list.addEventListener("click", (e) => {
      if (blockClick && e.detail !== 0) {
        e.preventDefault(); e.stopImmediatePropagation(); blockClick = false;
      }
    }, { capture: true, signal });
    list.addEventListener("contextmenu", (e) => { if (hold) e.preventDefault(); }, { signal });
    // Leave ordinary touch swipes to native scrolling; suspend it once a hold lifts the note.
    list.addEventListener("touchmove", (e) => {
      if (hold?.ghost && e.cancelable) e.preventDefault();
    }, { passive: false, signal });
    list.addEventListener("lostpointercapture", (e) => {
      if (e.target === list && e.pointerId === hold?.pointerId) endHold();
    }, { signal });
    window.addEventListener("pointermove", pointerMove, { signal });
    window.addEventListener("pointerup", up, { signal });
    window.addEventListener("pointercancel", (e) => { if (e.pointerId === hold?.pointerId) endHold(); }, { signal });
    window.addEventListener("blur", endHold, { signal });
    window.addEventListener("keydown", key, { capture: true, signal });
    return () => { listeners.abort(); endHold(); };
  }, [list]);

  return { listRef, announcement };
}
