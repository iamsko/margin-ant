/** How far the room title must be pulled before it switches rooms. */
export const SWITCH_DISTANCE = 90;

/** 1 for the next room, -1 for the one before, 0 when the pull was too short to mean it. */
export function roomStep(distance: number): -1 | 0 | 1 {
  if (Math.abs(distance) < SWITCH_DISTANCE) return 0;
  return distance < 0 ? 1 : -1;
}
