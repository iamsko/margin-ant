// What the weekly Routine says about this moment, for places outside the Routine sheet:
// the Now panel, the Focus room and block-start notifications.
import { nextSlot, resolveRoutineBlocks, slotAt, timeLabel, weekMinute, type Routine, type RoutineBlock } from "./routineModel.ts";

export type RoutineMoment = {
  /** The block happening now, its colour, and minutes left. */
  now: { block: RoutineBlock; name: string; color: string; left: number; started: number; until: string } | null;
  next: { block: RoutineBlock; name: string; color: string; wait: number; at: string } | null;
};

export function routineMoment(r: Routine | undefined, date: Date, hour24: boolean): RoutineMoment {
  if (!r || !r.blocks.length) return { now: null, next: null };
  const t = weekMinute(date);
  const cat = (b: RoutineBlock) => r.categories.find(c => c.id === b.category);
  const name = (b: RoutineBlock) => b.label || cat(b)?.name || "Untitled";
  // Older saves can still contain overlapping blocks. Use the same visible
  // intervals as the sheet without rewriting a vault just to read its clock.
  const schedule = { blocks: resolveRoutineBlocks(r.blocks) };
  const cur = slotAt(schedule, t), nxt = nextSlot(schedule, t);
  return {
    now: cur && {
      block: cur.slot.block, name: name(cur.slot.block), color: cat(cur.slot.block)?.color ?? "#999",
      left: cur.left, started: cur.slot.b - cur.slot.a - cur.left, until: timeLabel(cur.slot.block.end, hour24),
    },
    next: nxt && {
      block: nxt.slot.block, name: name(nxt.slot.block), color: cat(nxt.slot.block)?.color ?? "#999",
      wait: nxt.wait, at: timeLabel(nxt.slot.block.start, hour24),
    },
  };
}

export function minutesText(minutes: number): string {
  const total = Math.max(1, Math.round(minutes));
  const h = Math.floor(total / 60), m = total % 60;
  return h && m ? `${h} h ${m} min` : h ? `${h} h` : `${m} min`;
}

/**
 * A Focus rhythm that suits the block, by its category and words: long thinking gets 90/20,
 * other work 52/17; meals, rest and fun get none.
 */
export function rhythmFor(block: RoutineBlock, categoryName: string): string | null {
  const words = `${block.label} ${categoryName}`.toLowerCase();
  if (/deep|focus|write|code|study|homework|revise|research/.test(words)) return "ultradian";
  if (/work|class|admin|email|errand|chore|project/.test(words) || block.category === "work") return "desktime";
  return null;
}

/** "2 h 05 min", "42 min", "under a minute", "1 day 3 h". */
export function countdownText(minutes: number): string {
  const total = Math.floor(minutes);
  if (total < 1) return "under a minute";
  const d = Math.floor(total / 1440), h = Math.floor((total % 1440) / 60), m = total % 60;
  if (d) return h ? `${d} day${d > 1 ? "s" : ""} ${h} h` : `${d} day${d > 1 ? "s" : ""}`;
  if (h) return m ? `${h} h ${String(m).padStart(2, "0")} min` : `${h} h`;
  return `${m} min`;
}

