import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { arrowTarget, columnsIn, moveTo, type Slot } from "../lib/spaceOrder";
import { dropZone } from "../lib/spaceGroups";

const ITEM = "[data-drag-key]";
/** A finger must rest this long, so that swiping still scrolls. A mouse lifts as soon as it moves. */
const HOLD_MS = 250;
const SLOP = 6;
const EDGE = 72;
/** How long the pointer rests before the squares react, so passing over them moves nothing. */
const MOVE_WAIT = 160;
const MERGE_WAIT = 320;

type Intent = { type: "move"; key: string; after: boolean } | { type: "merge"; key: string } | { type: "end" };

interface Drag {
  key: string;
  pointerId: number;
  touch: boolean;
  startX: number;
  startY: number;
  x: number;
  y: number;
  /** Where inside the square it was picked up. */
  grabX: number;
  grabY: number;
  order: string[];
  lifted: boolean;
  timer: number;
  frame: number;
  wait: number;
  pending: string;
  merge: string | null;
}

interface Options {
  keys: string[];
  /** Must update the order shown before it returns, so the squares do not jump back. */
  onReorder: (keys: string[]) => void;
  /** Dropping one square onto the middle of another. */
  onMerge: (onto: string, moving: string) => void;
  canMerge: (onto: string, moving: string) => boolean;
  enabled: boolean;
  name: (key: string) => string;
}

/**
 * Holding a square and dragging it rearranges the grid; resting on the middle of another square
 * puts the two together. Alt and an arrow key move a square too.
 */
export function useGridDrag(options: Options) {
  const [grid, gridRef] = useState<HTMLDivElement | null>(null);
  const [preview, setPreview] = useState<string[] | null>(null);
  const [mergeKey, setMergeKey] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const latest = useRef(options);
  latest.current = options;
  const drag = useRef<Drag | null>(null);
  const focusNext = useRef<string | null>(null);
  const places = useRef(new Map<string, { x: number; y: number }>());

  const item = (key: string) => grid?.querySelector<HTMLElement>(`[data-drag-key="${CSS.escape(key)}"]`) ?? null;
  const slot = (element: HTMLElement): Slot => ({ x: element.offsetLeft, y: element.offsetTop, width: element.offsetWidth, height: element.offsetHeight });

  /** Keeps the lifted square under the pointer, wherever its place in the grid is now. */
  function follow() {
    const held = drag.current;
    const element = held && item(held.key);
    if (!held || !element || !grid) return;
    const box = grid.getBoundingClientRect();
    const x = held.x - box.left - held.grabX - element.offsetLeft;
    const y = held.y - box.top - held.grabY - element.offsetTop;
    element.style.transform = `translate(${x}px, ${y}px) scale(${held.merge ? 0.86 : 1.04})`;
  }

  // After each rearrangement the other squares glide from where they were.
  useLayoutEffect(() => {
    if (!grid) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const element of grid.querySelectorAll<HTMLElement>(ITEM)) {
      const key = element.dataset.dragKey!;
      const now = { x: element.offsetLeft, y: element.offsetTop };
      const before = places.current.get(key);
      if (before && !calm && drag.current?.key !== key && (before.x !== now.x || before.y !== now.y)) {
        element.animate(
          [{ transform: `translate(${before.x - now.x}px, ${before.y - now.y}px)` }, { transform: "none" }],
          { duration: 220, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
        );
      }
      places.current.set(key, now);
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
    const items = () => Array.from(grid.querySelectorAll<HTMLElement>(ITEM));
    const announce = (key: string, order: string[]) =>
      setAnnouncement(`${latest.current.name(key)} moved to position ${order.indexOf(key) + 1} of ${order.length}.`);

    function setMerge(key: string | null) {
      const held = drag.current;
      if (!held || held.merge === key) return;
      held.merge = key;
      setMergeKey(key);
      follow();
    }

    /** What the pointer is asking for where it is now. */
    function intent(): Intent | null {
      const held = drag.current!;
      const box = grid!.getBoundingClientRect();
      const point = { x: held.x - box.left, y: held.y - box.top };
      const others = items().filter((element) => element.dataset.dragKey !== held.key);
      for (const element of others) {
        const zone = dropZone(point, slot(element));
        if (!zone) continue;
        const key = element.dataset.dragKey!;
        if (zone === "onto" && latest.current.canMerge(key, held.key)) return { type: "merge", key };
        const after = zone === "after" || (zone === "onto" && point.x > element.offsetLeft + element.offsetWidth / 2);
        return { type: "move", key, after };
      }
      const all = items();
      const last = all[all.length - 1];
      if (!last || last.dataset.dragKey === held.key) return null;
      const end = slot(last);
      return point.y > end.y + end.height || (point.y >= end.y && point.x > end.x + end.width) ? { type: "end" } : null;
    }

    function act(wanted: Intent) {
      const held = drag.current;
      if (!held?.lifted) return;
      if (wanted.type === "merge") {
        setMerge(wanted.key);
        return;
      }
      const without = held.order.filter((key) => key !== held.key);
      const at = wanted.type === "end" ? without.length : without.indexOf(wanted.key) + (wanted.after ? 1 : 0);
      const next = moveTo(held.order, held.key, at);
      if (next.join() !== held.order.join()) {
        held.order = next;
        setPreview(next);
      }
    }

    function aim() {
      const held = drag.current;
      if (!held?.lifted) return;
      const wanted = intent();
      const signature = wanted ? `${wanted.type} ${"key" in wanted ? wanted.key : ""} ${"after" in wanted ? wanted.after : ""}` : "";
      if (held.merge && !(wanted?.type === "merge" && wanted.key === held.merge)) setMerge(null);
      if (signature !== held.pending) {
        held.pending = signature;
        window.clearTimeout(held.wait);
        if (wanted) held.wait = window.setTimeout(() => act(wanted), wanted.type === "merge" ? MERGE_WAIT : MOVE_WAIT);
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
      const element = held && item(held.key);
      if (!held || !element) return;
      window.clearTimeout(held.timer);
      held.lifted = true;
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
      const merge = held.merge;
      drag.current = null;
      window.clearTimeout(held.timer);
      window.clearTimeout(held.wait);
      window.cancelAnimationFrame(held.frame);
      if (!held.lifted) return;
      delete grid!.dataset.dragging;
      const element = item(held.key);
      if (element) {
        const from = element.style.transform;
        element.style.transform = "";
        delete element.dataset.lifted;
        if (keep && !merge) element.animate([{ transform: from }, { transform: "none" }], { duration: 200, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
      }
      if (keep && merge) latest.current.onMerge(merge, held.key);
      else if (keep && held.order.join() !== latest.current.keys.join()) {
        latest.current.onReorder(held.order);
        announce(held.key, held.order);
      }
      setMergeKey(null);
      setPreview(null);
    }

    grid.addEventListener("pointerdown", (event) => {
      swallowClick = false;
      release(false);
      const element = (event.target as Element).closest<HTMLElement>(ITEM);
      const { enabled, keys } = latest.current;
      if (event.button !== 0 || !event.isPrimary || !enabled || keys.length < 2 || !element) return;
      const box = grid.getBoundingClientRect();
      const touch = event.pointerType === "touch";
      drag.current = {
        key: element.dataset.dragKey!, pointerId: event.pointerId, touch,
        startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY,
        grabX: event.clientX - box.left - element.offsetLeft, grabY: event.clientY - box.top - element.offsetTop,
        order: keys, lifted: false, frame: 0, wait: 0, pending: "", merge: null,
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
      const { enabled, keys, onReorder } = latest.current;
      if (!element || !enabled) return;
      // The same keys move through note history elsewhere in the app.
      event.preventDefault();
      event.stopPropagation();
      const key = element.dataset.dragKey!;
      const to = arrowTarget(keys.indexOf(key), event.key, columnsIn(items().map(slot)), keys.length);
      if (to === null || event.repeat) return;
      const next = moveTo(keys, key, to);
      focusNext.current = key;
      onReorder(next);
      announce(key, next);
    }, { signal });

    return () => { release(false); listeners.abort(); };
  }, [grid]);

  return { gridRef, grid, order: preview ?? options.keys, mergeKey, announcement };
}
