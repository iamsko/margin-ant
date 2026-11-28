import { DAY_MINUTES, clockMinute } from "./routine";
import type { HabitStatus, RoutineWindow } from "../types";

export type DragKind = "create" | "move" | "start" | "end";

export interface TimelineAnchor {
  kind: DragKind;
  minute: number;
  start: number;
  duration: number;
}

export interface TimelineDraft {
  startMin: number;
  durationMin: number;
}

export function occurrenceStart(habit: HabitStatus, windowStart: number, segmentStart: number) {
  const start = clockMinute(habit.time_min - windowStart);
  return start > segmentStart ? start - DAY_MINUTES : start;
}

export function draftAt(anchor: TimelineAnchor, offset: number, window: RoutineWindow): TimelineDraft {
  let start = anchor.start;
  let end = start + anchor.duration;
  const delta = offset - anchor.minute;
  switch (anchor.kind) {
    case "create":
      start = Math.min(anchor.minute, offset, window.durationMin - 1);
      end = Math.min(window.durationMin, Math.max(start + 1, anchor.minute, offset));
      break;
    case "move":
      start += delta;
      end += delta;
      break;
    case "start":
      start = Math.max(end - DAY_MINUTES, Math.min(end - 1, start + delta));
      break;
    case "end":
      end = Math.max(start + 1, Math.min(start + DAY_MINUTES, end + delta));
      break;
  }
  return { startMin: clockMinute(window.startMin + start), durationMin: end - start };
}

/** Only simultaneous blocks share horizontal space. */
export function laneCounts(segments: { start: number; end: number; lane: number }[]) {
  const widths: number[] = [];
  let clusterStart = 0;
  let maxEnd = -1;
  let count = 1;
  for (let i = 0; i <= segments.length; i++) {
    const segment = segments[i];
    if (!segment || segment.start >= maxEnd) {
      for (let j = clusterStart; j < i; j++) widths[j] = count;
      clusterStart = i;
      maxEnd = -1;
      count = 1;
    }
    if (segment) {
      maxEnd = Math.max(maxEnd, segment.end);
      count = Math.max(count, segment.lane + 1);
    }
  }
  return widths;
}

export function hourMarks(window: RoutineWindow) {
  const marks = [0];
  const step = window.durationMin < 60 ? Math.max(1, Math.ceil(window.durationMin / 4)) : 60;
  for (let offset = step - (window.startMin % step); offset < window.durationMin; offset += step) {
    marks.push(offset);
  }
  marks.push(window.durationMin);
  return marks;
}
