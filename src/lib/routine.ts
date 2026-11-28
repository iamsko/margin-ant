import type { HabitStatus, RoutineWindow } from "../types";

export const DAY_MINUTES = 1440;

export function clockMinute(minute: number) {
  return ((minute % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
}

export function clockInput(minute: number) {
  const m = clockMinute(minute);
  return [Math.floor(m / 60), m % 60].map((v) => String(v).padStart(2, "0")).join(":");
}

export function readClock(input: string): number | undefined {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input)) return undefined;
  const [h, m] = input.split(":").map(Number);
  return h * 60 + m;
}

export function elapsed(start: number, end: number) {
  return clockMinute(end - start) || DAY_MINUTES;
}

interface Segment {
  habit: HabitStatus;
  start: number;
  end: number;
  lane: number;
}

/** All positions are offsets inside the planning window, including across midnight. */
export function routineLayout(habits: HabitStatus[], window: RoutineWindow) {
  const segments: Segment[] = [];
  for (const habit of habits) {
    const offset = clockMinute(habit.time_min - window.startMin);
    for (const from of [offset - DAY_MINUTES, offset]) {
      const start = Math.max(0, from);
      const end = Math.min(window.durationMin, from + habit.duration_min);
      if (end > start) segments.push({ habit, start, end, lane: 0 });
    }
  }
  segments.sort((a, b) => a.start - b.start || b.end - a.end);

  const laneEnds: number[] = [];
  const gaps: Array<{ start: number; end: number }> = [];
  let coveredUntil = 0;
  for (const segment of segments) {
    let lane = laneEnds.findIndex((end) => end <= segment.start);
    if (lane === -1) lane = laneEnds.length;
    segment.lane = lane;
    laneEnds[lane] = segment.end;
    if (segment.start > coveredUntil) gaps.push({ start: coveredUntil, end: segment.start });
    coveredUntil = Math.max(coveredUntil, segment.end);
  }
  if (coveredUntil < window.durationMin) gaps.push({ start: coveredUntil, end: window.durationMin });
  const free = gaps.reduce((sum, g) => sum + g.end - g.start, 0);
  return { segments, gaps, free, planned: window.durationMin - free, lanes: Math.max(1, laneEnds.length) };
}
