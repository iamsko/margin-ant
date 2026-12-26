// Tells a mouse wheel from a touchpad. A mouse wheel zooms, a touchpad moves the page, and a pinch (or Ctrl) zooms.
export type WheelLike = Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "ctrlKey" | "metaKey" | "timeStamp"> & { wheelDeltaY?: number };
export type WheelMove = { k: "pan"; dx: number; dy: number } | { k: "zoom"; factor: number; /** ease into it: the wheel moves in steps, fingers do not */ smooth: boolean };

const PAUSE = 250;

/** Reads one stream of wheel events. The device is worked out once per turn, so a fast swipe never becomes a zoom half way. */
export function wheelReader(): (e: WheelLike) => WheelMove {
  let last = -Infinity, mouse = false;
  return e => {
    if (e.timeStamp - last > PAUSE) mouse = e.deltaX === 0 && (e.deltaMode === 1 || (!!e.wheelDeltaY && e.wheelDeltaY % 120 === 0));
    last = e.timeStamp;
    const unit = e.deltaMode === 1 ? 32 : 1;
    if (mouse) {
      const notches = Math.max(-3, Math.min(3, (e.deltaY * unit) / 100));
      return { k: "zoom", factor: Math.exp(-notches * 0.19), smooth: true };
    }
    if (e.ctrlKey || e.metaKey) return { k: "zoom", factor: Math.exp(-Math.max(-24, Math.min(24, e.deltaY)) * 0.01), smooth: false };
    return { k: "pan", dx: e.deltaX * unit, dy: e.deltaY * unit };
  };
}
