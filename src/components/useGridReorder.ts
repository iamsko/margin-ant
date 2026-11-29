import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { arrowTarget, columnsIn, moveTo, slotAt, type Slot } from "../lib/spaceOrder";

const ITEM = "[data-reorder-space]";
/** A finger must rest this long, so that swiping still scrolls. A mouse lifts as soon as it moves. */
const HOLD_MS = 250;
const SLOP = 6;
const EDGE = 72;

interface Drag {
  id: string;
  pointerId: number;
  touch: boolean;
  startX: number;
  startY: number;
  x: number;
  y: number;
  /** Where inside the square it was picked up. */
  grabX: number;
  grabY: number;
  slots: Slot[];
  order: string[];
  lifted: boolean;
  timer: number;
  frame: number;
}

interface Options {
  ids: string[];
  /** Must update the order shown before it returns, so the squares do not jump back. */
  onReorder: (ids: string[]) => void;
  enabled: boolean;
  name: (id: string) => string;
}

/** Holding a square and dragging it rearranges the grid. Alt and an arrow key do the same. */
export function useGridReorder(options: Options) {
  const [grid, gridRef] = useState<HTMLDivElement | null>(null);
  const [preview, setPreview] = useState<string[] | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const latest = useRef(options);
  latest.current = options;
  const drag = useRef<Drag | null>(null);
  const focusNext = useRef<string | null>(null);
  const places = useRef(new Map<string, { x: number; y: number }>());

  const item = (id: string) => grid?.querySelector<HTMLElement>(`[data-reorder-space="${CSS.escape(id)}"]`) ?? null;

  /** Keeps the lifted square under the pointer, wherever its place in the grid is now. */
  function follow() {
    const held = drag.current;
    const element = held && item(held.id);
    if (!held || !element || !grid) return;
    const box = grid.getBoundingClientRect();
    const x = held.x - box.left - held.grabX - element.offsetLeft;
    const y = held.y - box.top - held.grabY - element.offsetTop;
    element.style.transform = `translate(${x}px, ${y}px) scale(1.04)`;
  }

  // After each rearrangement the other squares glide from where they were.
  useLayoutEffect(() => {
    if (!grid) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const element of grid.querySelectorAll<HTMLElement>(ITEM)) {
      const id = element.dataset.reorderSpace!;
      const now = { x: element.offsetLeft, y: element.offsetTop };
      const before = places.current.get(id);
      if (before && !calm && drag.current?.id !== id && (before.x !== now.x || before.y !== now.y)) {
        element.animate(
          [{ transform: `translate(${before.x - now.x}px, ${before.y - now.y}px)` }, { transform: "none" }],
          { duration: 220, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
        );
      }
      places.current.set(id, now);
    }
    if (drag.current?.lifted) follow();
    if (focusNext.current) {
      item(focusNext.current)?.querySelector<HTMLElement>(".space-tile-open")?.focus();
      focusNext.current = null;
    }
  });

  useEffect(() => {
    if (!grid) return;
    const listeners = new AbortController();
    const { signal } = listeners;
    let swallowClick = false;
    const slotsNow = () => Array.from(grid.querySelectorAll<HTMLElement>(ITEM), (element) => ({
      x: element.offsetLeft, y: element.offsetTop, width: element.offsetWidth, height: element.offsetHeight,
    }));
    const announce = (id: string, order: string[]) =>
      setAnnouncement(`${latest.current.name(id)} moved to position ${order.indexOf(id) + 1} of ${order.length}.`);

    function aim() {
      const held = drag.current;
      if (!held?.lifted || !grid) return;
      const box = grid.getBoundingClientRect();
      const target = slotAt({ x: held.x - box.left, y: held.y - box.top }, held.slots);
      if (target !== null) {
        const next = moveTo(held.order, held.id, target);
        if (next !== held.order) {
          held.order = next;
          setPreview(next);
        }
      }
      follow();
    }

    // Near the top or bottom edge the page scrolls, so a square can travel further than the window.
    function scroll() {
      const held = drag.current;
      const page = grid?.closest<HTMLElement>(".library-scroll");
      if (!held?.lifted || !page) return;
      const box = page.getBoundingClientRect();
      const up = Math.max(0, box.top + EDGE - held.y);
      const down = Math.max(0, held.y - (box.bottom - EDGE));
      if (up || down) {
        const before = page.scrollTop;
        page.scrollTop += Math.round((down - up) / 5);
        if (page.scrollTop !== before) aim();
      }
      held.frame = window.requestAnimationFrame(scroll);
    }

    function lift() {
      const held = drag.current;
      const element = held && item(held.id);
      if (!held || !element) return;
      window.clearTimeout(held.timer);
      held.lifted = true;
      held.slots = slotsNow();
      swallowClick = true;
      element.dataset.lifted = "";
      grid!.dataset.dragging = "";
      setPreview(held.order);
      follow();
      scroll();
    }

    function release(keep: boolean) {
      const held = drag.current;
      if (!held) return;
      drag.current = null;
      window.clearTimeout(held.timer);
      window.cancelAnimationFrame(held.frame);
      if (!held.lifted) return;
      delete grid!.dataset.dragging;
      const element = item(held.id);
      if (element) {
        const from = element.style.transform;
        element.style.transform = "";
        delete element.dataset.lifted;
        if (keep) element.animate([{ transform: from }, { transform: "none" }], { duration: 200, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
      }
      if (keep && held.order.join() !== latest.current.ids.join()) {
        latest.current.onReorder(held.order);
        announce(held.id, held.order);
      }
      setPreview(null);
    }

    grid.addEventListener("pointerdown", (event) => {
      swallowClick = false;
      release(false);
      const target = event.target as Element;
      const element = target.closest<HTMLElement>(ITEM);
      const { enabled, ids } = latest.current;
      if (event.button !== 0 || !event.isPrimary || !enabled || ids.length < 2) return;
      if (!element || target.closest(".space-tile-actions")) return;
      const box = grid.getBoundingClientRect();
      const touch = event.pointerType === "touch";
      drag.current = {
        id: element.dataset.reorderSpace!, pointerId: event.pointerId, touch,
        startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
        grabX: event.clientX - box.left - element.offsetLeft, grabY: event.clientY - box.top - element.offsetTop,
        slots: [], order: ids, lifted: false, frame: 0,
        timer: touch ? window.setTimeout(lift, HOLD_MS) : 0,
      };
    }, { signal });

    window.addEventListener("pointermove", (event) => {
      const held = drag.current;
      if (!held || event.pointerId !== held.pointerId) return;
      held.x = event.clientX;
      held.y = event.clientY;
      if (held.lifted) aim();
      else if (Math.hypot(held.x - held.startX, held.y - held.startY) > SLOP) {
        if (held.touch) release(false);
        else { lift(); aim(); }
      }
    }, { signal });
    window.addEventListener("pointerup", (event) => { if (event.pointerId === drag.current?.pointerId) release(true); }, { signal });
    window.addEventListener("pointercancel", (event) => { if (event.pointerId === drag.current?.pointerId) release(false); }, { signal });
    window.addEventListener("blur", () => release(false), { signal });
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && drag.current?.lifted) { event.preventDefault(); event.stopPropagation(); release(false); }
    }, { capture: true, signal });

    // Letting go after a drag must not open the space.
    grid.addEventListener("click", (event) => {
      if (!swallowClick || event.detail === 0) return;
      event.preventDefault();
      event.stopPropagation();
      swallowClick = false;
    }, { capture: true, signal });
    grid.addEventListener("dragstart", (event) => event.preventDefault(), { signal });
    grid.addEventListener("touchmove", (event) => { if (drag.current?.lifted) event.preventDefault(); }, { passive: false, signal });

    grid.addEventListener("keydown", (event) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !event.key.startsWith("Arrow")) return;
      const element = (event.target as Element).closest(".space-tile-open")?.closest<HTMLElement>(ITEM);
      const { enabled, ids, onReorder } = latest.current;
      if (!element || !enabled) return;
      // The same keys move through note history elsewhere in the app.
      event.preventDefault();
      event.stopPropagation();
      const id = element.dataset.reorderSpace!;
      const to = arrowTarget(ids.indexOf(id), event.key, columnsIn(slotsNow()), ids.length);
      if (to === null || event.repeat) return;
      const next = moveTo(ids, id, to);
      focusNext.current = id;
      onReorder(next);
      announce(id, next);
    }, { signal });

    return () => { release(false); listeners.abort(); };
  }, [grid]);

  return { gridRef, order: preview ?? options.ids, announcement };
}
