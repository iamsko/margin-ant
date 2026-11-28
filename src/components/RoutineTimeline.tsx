import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Check, ChevronDown, ChevronUp, Plus } from "lucide-react";
import type { HabitStatus, RoutineWindow } from "../types";
import { BLOCK_COLORS, fmtDuration, fmtTime, nowMinutes } from "../lib/dayPlan";
import { clockMinute, routineLayout } from "../lib/routine";
import { draftAt, hourMarks, laneCounts, occurrenceStart, type DragKind, type TimelineAnchor, type TimelineDraft } from "../lib/routineTimeline";

interface Props {
  habits: HabitStatus[];
  window: RoutineWindow;
  compact?: boolean;
  pending?: boolean;
  isToday?: boolean;
  onCreate: (startMin: number, durationMin: number) => void;
  onEdit: (habit: HabitStatus) => void;
  onCheck: (habit: HabitStatus) => void;
  onUpdate: (habit: HabitStatus, startMin: number, durationMin: number) => void | Promise<void>;
  onPreview: (preview: RoutinePreview | null) => void;
}

export type RoutinePreview = TimelineDraft & { kind: DragKind; habit?: HabitStatus };
interface PointerDrag {
  pointerId: number;
  touch: boolean;
  ready: boolean;
  moved: boolean;
  x: number;
  y: number;
  startX: number;
  startY: number;
  timer: number;
  anchor: TimelineAnchor;
  habit?: HabitStatus;
}

function range(start: number, duration: number) {
  return fmtTime(start) + " – " + fmtTime(start + duration) + (clockMinute(start) + duration >= 1440 ? " (+1 day)" : "");
}

function shortTime(minute: number) {
  return fmtTime(minute).replace(":00", "");
}

export function RoutineTimeline(props: Props) {
  return <Timeline key={props.window.startMin + "/" + props.window.durationMin} {...props} />;
}

function Timeline({ habits, window: planning, compact = false, pending = false, isToday = true, onCreate, onEdit, onCheck, onUpdate, onPreview }: Props) {
  const gridRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const active = useRef<PointerDrag | null>(null);
  const suppressClick = useRef(false);
  const latest = useRef({ habits, pending, onUpdate, onCreate });
  latest.current = { habits, pending, onUpdate, onCreate };
  const [preview, setPreview] = useState<RoutinePreview | null>(null);
  const [hoverSlot, setHoverSlot] = useState<number | null>(null);
  const [viewport, setViewport] = useState({ top: 0, contentTop: 0, height: 0, atEnd: false });
  const [clock, setClock] = useState(nowMinutes);
  const layout = useMemo(() => routineLayout(habits, planning), [habits, planning]);
  const lanes = useMemo(() => laneCounts(layout.segments), [layout]);
  const height = Math.max(compact ? 180 : 250, planning.durationMin * (compact ? .9 : 1.17));
  const marks = useMemo(() => hourMarks(planning), [planning]);
  const scale = height / planning.durationMin;
  const relativeNow = clockMinute(clock - planning.startMin);
  const shownTop = Math.min(planning.durationMin, Math.max(0, Math.round(viewport.contentTop / scale)));
  const shownEnd = Math.min(planning.durationMin, Math.max(shownTop, Math.round((viewport.height + viewport.contentTop) / scale)));

  useEffect(() => { onPreview(preview); }, [onPreview, preview]);

  const readViewport = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !gridRef.current) return;
    const top = el.scrollTop;
    const height = el.clientHeight;
    const contentTop = el.getBoundingClientRect().top + el.clientTop - gridRef.current.getBoundingClientRect().top;
    const atEnd = top + height >= el.scrollHeight - 1;
    setViewport(prev => prev.top === top && prev.height === height && prev.atEnd === atEnd && prev.contentTop === contentTop
      ? prev : { top, height, contentTop, atEnd });
  }, []);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // Open near the first scheduled block, keeping its start and hour label in view.
    const first = routineLayout(latest.current.habits, planning).segments[0];
    el.scrollTop = Math.max(0, (first?.start ?? 0) * scale - 18);
    readViewport();
    const observer = new ResizeObserver(readViewport);
    observer.observe(el);
    return () => observer.disconnect();
  }, [planning.startMin, planning.durationMin, scale, readViewport]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(nowMinutes()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const grid = gridRef.current;
    const scroll = scrollRef.current;
    if (!grid || !scroll) return;
    const { startMin, durationMin } = planning;
    const controller = new AbortController();
    const { signal } = controller;
    let frame = 0;

    function minuteAt(y: number) {
      const r = grid!.getBoundingClientRect();
      return Math.max(0, Math.min(durationMin, Math.round((y - r.top) * durationMin / Math.max(1, r.height))));
    }
    function draft(drag: PointerDrag) {
      return draftAt(drag.anchor, minuteAt(drag.y), { startMin, durationMin });
    }
    function stop() {
      const drag = active.current;
      active.current = null;
      window.cancelAnimationFrame(frame);
      if (drag) {
        window.clearTimeout(drag.timer);
        if (grid!.hasPointerCapture?.(drag.pointerId)) grid!.releasePointerCapture(drag.pointerId);
      }
      setPreview(null);
    }
    function show(drag: PointerDrag) {
      const next = draft(drag);
      setPreview((prev) => prev && prev.startMin === next.startMin && prev.durationMin === next.durationMin
        && prev.kind === drag.anchor.kind ? prev : { ...next, habit: drag.habit, kind: drag.anchor.kind });
    }
    function scrollFrame() {
      const drag = active.current;
      if (!drag?.moved) return;
      const r = scroll!.getBoundingClientRect();
      if (drag.x >= r.left && drag.x <= r.right && drag.y >= r.top - 18 && drag.y <= r.bottom + 18) {
        const edge = Math.min(38, r.height / 4);
        const dist = drag.y < r.top + edge ? drag.y - r.top - edge :
          drag.y > r.bottom - edge ? drag.y - (r.bottom - edge) : 0;
        if (dist) {
          const was = scroll!.scrollTop;
          scroll!.scrollTop += Math.sign(dist) * Math.min(10, Math.ceil(Math.abs(dist) / 4));
          if (was !== scroll!.scrollTop) show(drag);
        }
      }
      frame = window.requestAnimationFrame(scrollFrame);
    }
    function down(e: PointerEvent) {
      if (e.button !== 0 || e.isPrimary === false || !(e.target instanceof Element)) return;
      suppressClick.current = false;
      if (latest.current.pending || e.target.closest(".rt-check")) return;
      stop();
      const block = e.target.closest<HTMLElement>(".rt-block");
      const habit = block ? latest.current.habits.find((h) => h.id === block.dataset.habitId) : undefined;
      const minute = minuteAt(e.clientY);
      let kind: DragKind = "create";
      if (habit) {
        const handle = e.target.closest<HTMLElement>(".rt-handle");
        kind = handle?.classList.contains("is-start") ? "start" : handle ? "end" : "move";
      }
      setHoverSlot(null);
      const drag: PointerDrag = { pointerId: e.pointerId, touch: e.pointerType === "touch", ready: e.pointerType !== "touch" || kind === "start" || kind === "end",
        moved: false, x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, timer: 0, habit,
        anchor: { kind, minute, start: habit ? occurrenceStart(habit, startMin, Number(block!.dataset.segmentStart)) : minute,
          duration: habit?.duration_min ?? 1 } };
      active.current = drag;
      if (drag.touch) drag.timer = window.setTimeout(() => { drag.ready = true; }, 250);
    }
    function pointerMove(e: PointerEvent) {
      const drag = active.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (!drag.moved) {
        if (Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 4) return;
        suppressClick.current = true;
        if (!drag.ready) { stop(); return; }
        drag.moved = true;
        try { grid!.setPointerCapture?.(e.pointerId); } catch { /* Window still tracks this pointer. */ }
        frame = window.requestAnimationFrame(scrollFrame);
      }
      show(drag);
    }
    function up(e: PointerEvent) {
      const drag = active.current;
      if (!drag || e.pointerId !== drag.pointerId) return;
      drag.x = e.clientX; drag.y = e.clientY;
      const value = draft(drag);
      const r = scroll!.getBoundingClientRect();
      const inside = drag.x >= r.left && drag.x <= r.right && drag.y >= r.top && drag.y <= r.bottom;
      stop();
      if (!drag.moved || !inside || latest.current.pending) return;
      if (!drag.habit) latest.current.onCreate(value.startMin, value.durationMin);
      else if (value.startMin !== drag.habit.time_min || value.durationMin !== drag.habit.duration_min) {
        void latest.current.onUpdate(drag.habit, value.startMin, value.durationMin);
      }
    }
    grid.addEventListener("pointerdown", down, { signal });
    grid.addEventListener("contextmenu", (e) => { if (active.current?.touch) e.preventDefault(); }, { signal });
    grid.addEventListener("touchmove", (e) => {
      if (active.current?.ready && e.cancelable) e.preventDefault();
    }, { signal, passive: false });
    grid.addEventListener("lostpointercapture", (e) => {
      if (e.target === grid && e.pointerId === active.current?.pointerId) stop();
    }, { signal });
    window.addEventListener("pointermove", pointerMove, { signal });
    window.addEventListener("pointerup", up, { signal });
    window.addEventListener("pointercancel", (e) => { if (e.pointerId === active.current?.pointerId) stop(); }, { signal });
    window.addEventListener("blur", stop, { signal });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && active.current) {
        e.preventDefault();
        suppressClick.current = true;
        stop();
      }
    }, { signal, capture: true });
    return () => { controller.abort(); stop(); };
  }, [planning.startMin, planning.durationMin]);

  const ghostHabit: HabitStatus | undefined = preview && {
    id: "preview", name: preview.habit?.name || "New block", time_min: preview.startMin,
    duration_min: preview.durationMin, color: preview.habit?.color || "slate", done: false, streak: 0,
  } || undefined;

  const previewAction = preview && (preview.kind === "create" ? "New block" : preview.kind === "move" ? "Moving block" : "Resizing block");
  return <div className={"rt-timeline" + (compact ? " is-compact" : "") + (preview ? " is-adjusting" : "")} data-testid="routine-timeline">
    <div className="rt-toolbar">
      <span className="rt-toolbar-range">{preview ? <>
        <strong>{previewAction}</strong> {range(preview.startMin, preview.durationMin)} <b>{fmtDuration(preview.durationMin)}</b>
      </> : shortTime(planning.startMin + shownTop) + " – " + shortTime(planning.startMin + shownEnd)}</span>
      <div>
        <button type="button" title="Earlier hours" aria-label="Earlier hours" disabled={viewport.top <= 1}
          onClick={() => scrollRef.current?.scrollBy({ top: -Math.max(60, viewport.height * .8) })}><ChevronUp size={15} /></button>
        <button type="button" title="Later hours" aria-label="Later hours" disabled={viewport.atEnd}
          onClick={() => scrollRef.current?.scrollBy({ top: Math.max(60, viewport.height * .8) })}><ChevronDown size={15} /></button>
      </div>
    </div>
    <div className="rt-scroll scroller" ref={scrollRef} onScroll={readViewport} tabIndex={0} role="region" aria-label="Daily routine timetable">
      <div className="rt-canvas" style={{ height }}>
        {marks.map((offset, i) => {
          const isEnd = offset === planning.durationMin;
          const previous = marks[i - 1];
          const showLabel = i === 0 || ((offset - previous) * scale >= 21 && (isEnd || (planning.durationMin - offset) * scale >= 21));
          return <div className={"rt-hour-line" + (isEnd ? " is-last" : "") + (offset === 0 ? " is-first" : "")}
            key={offset} style={{ top: offset * scale }}>
            {showLabel && <span className="rt-hour-label">{shortTime(planning.startMin + offset)}</span>}
          </div>;
        })}
        <div className="rt-grid" data-testid="routine-timeline-grid" ref={gridRef}
          onPointerLeave={() => setHoverSlot(null)}
          onPointerMove={e => {
            if (e.pointerType !== "mouse" || active.current || pending || e.target !== e.currentTarget) {
              setHoverSlot(null);
              return;
            }
            const r = e.currentTarget.getBoundingClientRect();
            setHoverSlot(Math.max(0, Math.min(planning.durationMin - 1, Math.round((e.clientY - r.top) / scale))));
          }}
          onClickCapture={e => {
            if (suppressClick.current && e.detail !== 0) { e.stopPropagation(); e.preventDefault(); suppressClick.current = false; }
          }}
          onClick={e => {
            if (e.target !== e.currentTarget || pending) return;
            const r = e.currentTarget.getBoundingClientRect();
            const offset = Math.max(0, Math.min(planning.durationMin - 1, Math.round((e.clientY - r.top) * planning.durationMin / Math.max(1, r.height))));
            onCreate(clockMinute(planning.startMin + offset), Math.min(30, planning.durationMin - offset));
          }}>
          {hoverSlot !== null && !preview && <div className="rt-hover-slot" aria-hidden="true"
            style={{ top: hoverSlot * scale }}><Plus size={13} /> {fmtTime(planning.startMin + hoverSlot)}</div>}
          {layout.segments.map(({ habit, start, end, lane }, index) => {
            const duration = (end - start) * scale;
            const columns = lanes[index];
            const startOffset = occurrenceStart(habit, planning.startMin, start);
            const color = BLOCK_COLORS.find(c => c.id === habit.color) ?? BLOCK_COLORS[0];
            const time = range(habit.time_min, habit.duration_min);
            const style = { top: start * scale, height: duration,
              left: "calc(" + (lane / columns) * 100 + "% + 7px)", width: "calc(" + (100 / columns) + "% - 14px)",
              "--rt-color": "var(--routine-" + color.id + "," + color.hex + ")" } as CSSProperties;
            return <div key={habit.id + "-" + start} data-habit-id={habit.id} data-color={color.id} data-segment-start={start}
              className={"rt-block" + (duration >= 105 ? " is-tall" : "") + (duration > 310 ? " is-long" : "") + (duration < 38 ? " is-short" : "") + (duration < 18 ? " is-tiny" : "") +
                (habit.done ? " is-done" : "") + (preview?.habit?.id === habit.id ? " is-moving" : "")}
              data-testid={"routine-timeline-" + habit.id} style={style}
              onClick={event => {
                // A one-minute card can consist entirely of its painted border.
                if (!pending && (event.target === event.currentTarget ||
                    (event.target as Element).classList.contains("rt-handle"))) onEdit(habit);
              }}>
              <button className="rt-block-open" type="button" title={habit.name + " · " + time + " · " + fmtDuration(habit.duration_min)}
                aria-label={"Edit block " + habit.name} disabled={pending} onClick={() => onEdit(habit)}>
                <span className="rt-label"><span className="rt-title">{habit.name}</span>
                  <span className="rt-time">{time}</span>
                  <span className="rt-duration">{fmtDuration(habit.duration_min)}</span></span>
              </button>
              {duration >= 26 && <button type="button" className="rt-check" role="checkbox" aria-checked={habit.done}
                title={(habit.done ? "Uncheck " : "Complete ") + habit.name} aria-label={(habit.done ? "Uncheck " : "Complete ") + habit.name}
                disabled={pending} onClick={() => onCheck(habit)}>{habit.done && <Check size={12} strokeWidth={2.6} />}</button>}
              {duration >= 16 && startOffset === start && <span className="rt-handle is-start" title="Drag to change start time" aria-hidden="true" />}
              {duration >= 16 && startOffset + habit.duration_min === end && <span className="rt-handle is-end" title="Drag to change end time" aria-hidden="true" />}
            </div>;
          })}
          {isToday && relativeNow < planning.durationMin && <div className="rt-now" style={{ top: relativeNow * scale, pointerEvents: "none" }} aria-hidden="true" />}
          {preview && ghostHabit && routineLayout([ghostHabit], planning).segments.map(({ start, end }) =>
            <div className={"rt-preview is-" + (preview.kind === "create" || preview.kind === "move" ? preview.kind : "resize")}
              key={start} style={{ top: start * scale, height: (end - start) * scale }}>
              <span className="rt-title">{ghostHabit.name}</span>
              <span className="rt-time">{range(preview.startMin, preview.durationMin)} · {fmtDuration(preview.durationMin)}</span>
            </div>)}
        </div>
      </div>
    </div>
    <span className="rt-readout" role="status">{preview ? range(preview.startMin, preview.durationMin) : ""}</span>
  </div>;
}
