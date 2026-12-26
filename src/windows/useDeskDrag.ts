import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import {
  activeId,
  displayDesk,
  dragRect,
  fit,
  floatingRect,
  floatWindow,
  limits,
  MAIN,
  raise,
  resizeDivider,
  setRect,
  snapAt,
  snapWindow,
  swap,
  type Cuts,
  type Desk,
  type Grip,
  type Rect,
} from "./desk";
import { changeDesk, getDesk } from "./deskStore";

type Preview = { desk: Desk; moving?: string; rect?: Rect; hint?: Rect; label?: string };
type Action = { id: string; grip: Grip } | { axis: keyof Cuts };
const center = (r: Rect, x: number, y: number) =>
  Math.abs(x - r.x - r.w / 2) < r.w * 0.35 && Math.abs(y - r.y - r.h / 2) < r.h * 0.36;

export function useDeskDrag(area: RefObject<HTMLDivElement | null>) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);

  function begin(e: ReactPointerEvent<HTMLElement>, action: Action) {
    if (cancel.current || !area.current || !e.isPrimary || e.button !== 0) return;
    const tab = e.currentTarget.classList.contains("win-tab");
    if (!tab && (e.target as Element).closest("button, input, select")) return;
    const box = area.current.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const d = getDesk(),
      view = displayDesk(d, box);
    const moving = "grip" in action && action.grip === "move";
    const id = "id" in action ? action.id : activeId(d);
    const origin = view.rect(id);
    if (!origin || view.compact || ("axis" in action && !view.layout)) return;
    const initial: Rect = origin;
    e.preventDefault();
    const el: HTMLElement = e.currentTarget,
      pointer = e.pointerId;
    if ("axis" in action) el.focus({ preventScroll: true });
    el.setPointerCapture(pointer);
    const sx = e.clientX,
      sy = e.clientY,
      min = limits(box);
    const tiled = !!d.layout?.order.includes(id);
    const win = d.wins.find((w) => w.id === id);
    const fromTile = tiled || !!d.zoom || tab;
    const start =
      moving && fromTile && id !== MAIN
        ? fit(win?.previous ?? (tiled ? floatingRect() : win!.rect), min.w, min.h)
        : initial;
    const anchor = tab
      ? 0.5
      : Math.max(0.05, Math.min(0.95, ((sx - box.left) / box.width - initial.x) / initial.w));
    let frame = 0,
      lifted = false,
      last: PointerEvent;
    const ctrl = new AbortController();
    const { signal } = ctrl;
    function position(ev: PointerEvent, commit: boolean): Preview {
      const dx = (ev.clientX - sx) / box.width,
        dy = (ev.clientY - sy) / box.height;
      if ("axis" in action) {
        const value = view.layout!.cuts[action.axis] + (action.axis === "y" ? dy : dx);
        return { desk: resizeDivider(d, box, action.axis, value) };
      }
      if (!moving) return { desk: setRect(d, id, dragRect(start, action.grip, dx, dy, min.w, min.h)) };
      const x = (ev.clientX - box.left) / box.width,
        y = (ev.clientY - box.top) / box.height;
      if (tab && y < 0) return { desk: d };
      const rect = fromTile
        ? fit({ ...start, x: x - anchor * start.w, y: y - 18 / box.height }, min.w, min.h)
        : dragRect(start, "move", dx, dy, min.w, min.h);
      const ghost = { desk: d, moving: id, rect };
      // A larger corner target than the edge strip keeps quarter snapping easy on high-DPI displays.
      const corner = Math.min(x, 1 - x) * box.width < 52 && Math.min(y, 1 - y) * box.height < 52;
      const hint = snapAt(x, y, (corner ? 52 : 20) / box.width, (corner ? 52 : 18) / box.height);
      if (hint) {
        const next = snapWindow(d, id, hint);
        const target = displayDesk(next, box);
        if (!target.compact || (hint.h === 1 && hint.w === 1)) {
          return commit
            ? { desk: next }
            : {
                ...ghost,
                hint: target.rect(id) ?? hint,
                label: hint.w === 1 && hint.h === 1 ? "Maximize" : "Snap",
              };
        }
      }
      if (tiled && !d.zoom) {
        const over = d.layout!.order.find((other) => other !== id && center(view.rect(other)!, x, y));
        if (over) return commit ? { desk: swap(d, id, over) } : { ...ghost, hint: view.rect(over)!, label: "Swap" };
        if (center(initial, x, y))
          return commit ? { desk: d } : { ...ghost, hint: initial, label: "Keep in place" };
      }
      if (id === MAIN) return { desk: d };
      return commit ? { desk: setRect(raise(floatWindow(d, id), id), id, rect) } : ghost;
    }
    function move(ev: PointerEvent) {
      if (ev.pointerId !== pointer) return;
      if (!lifted) {
        if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
        lifted = true;
        window.getSelection()?.removeAllRanges();
        document.documentElement.dataset.deskDrag = moving ? "move" : "resize";
        document.documentElement.style.setProperty(
          "--desk-cursor",
          moving ? "grabbing" : getComputedStyle(el).cursor,
        );
      }
      last = ev;
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          setPreview(position(last, false));
        });
    }
    function finish(ev?: PointerEvent) {
      ctrl.abort();
      cancel.current = null;
      cancelAnimationFrame(frame);
      if (el.hasPointerCapture(pointer)) el.releasePointerCapture(pointer);
      delete document.documentElement.dataset.deskDrag;
      document.documentElement.style.removeProperty("--desk-cursor");
      setPreview(null);
      if (ev && lifted && d === getDesk()) {
        // Captured pointers deliver a click to the original tab after the drop.
        if (tab) {
          const block = (click: MouseEvent) => click.stopImmediatePropagation();
          el.addEventListener("click", block, { capture: true, once: true });
          window.setTimeout(() => el.removeEventListener("click", block, true), 0);
        }
        changeDesk(() => position(ev, true).desk);
      }
    }
    const abort = () => finish();
    cancel.current = abort;
    el.addEventListener("pointermove", move, { signal });
    el.addEventListener(
      "pointerup",
      (ev) => {
        if (ev.pointerId === pointer) finish(ev);
      },
      { signal },
    );
    el.addEventListener("pointercancel", abort, { signal });
    el.addEventListener("lostpointercapture", abort, { signal });
    window.addEventListener("blur", abort, { signal });
    window.addEventListener("resize", abort, { signal });
    window.addEventListener(
      "keydown",
      (ev) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopImmediatePropagation();
          abort();
        }
      },
      { capture: true, signal },
    );
  }

  return { preview, begin };
}
