// Where a menu opens: under its button, pulled inside the window, and never taller than the room below it.
interface Box { left: number; top: number; bottom: number; width: number }
interface Size { width: number; height: number }

const GAP = 6, EDGE = 8;

export function placeMenu(button: Box, menu: Size, window: Size) {
  const left = Math.max(EDGE, Math.min(button.left, window.width - menu.width - EDGE));
  const below = window.height - button.bottom - GAP - EDGE;
  // Almost no room below: slide up over the button instead of opening a sliver.
  const wanted = Math.min(menu.height, window.height - EDGE * 2);
  const top = below >= Math.min(wanted, 160) ? button.bottom + GAP : Math.max(EDGE, window.height - EDGE - wanted);
  return {
    left, top,
    maxHeight: window.height - top - EDGE,
    /** The point of the menu nearest its button: it grows from there. */
    origin: Math.max(0, Math.min(menu.width, button.left + button.width / 2 - left)),
  };
}
