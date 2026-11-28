import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { Check, ChevronDown, Clock3, GripVertical, Maximize2, Minimize2, Plus, Repeat2 } from "lucide-react";
import { getHabitsForDay, getRoutineWindow, reorderHabits, setHabitCheck, setRoutineWindow, updateHabit } from "../lib/api";
import { BLOCK_COLORS, colorHex, fmtDuration, fmtTime } from "../lib/dayPlan";
import { todayKey } from "../lib/dailyDate";
import { DAY_MINUTES, clockMinute, routineLayout } from "../lib/routine";
import type { HabitStatus, RoutineWindow } from "../types";
import { RoutineDialog, type RoutineAction } from "./RoutineDialog";
import { RoutineTimeline, type RoutinePreview } from "./RoutineTimeline";
import "../styles/routine.css";

interface HabitBlocksProps {
  date: string;
  compact?: boolean;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  onChanged?: () => void;
}

const ROUTINE_UPDATED = "folio:routine-updated";
const DRAG_FORMAT = "application/x-folio-routine-block";
const TIME_WINDOWS = [
  { label: "Full day", startMin: 0, durationMin: DAY_MINUTES },
  { label: "12–5 AM", startMin: 0, durationMin: 300 },
  { label: "5 AM–noon", startMin: 300, durationMin: 420 },
  { label: "Noon–midnight", startMin: 720, durationMin: 720 },
];

function rangeLabel(start: number, duration: number) {
  start = clockMinute(start);
  return fmtTime(start) + " – " + fmtTime(start + duration) + (start + duration >= DAY_MINUTES ? " (+1 day)" : "");
}

function overlappingMinutes(segments: {start: number; end: number}[], duration: number) {
  const boundaries = new Int32Array(duration + 1);
  for (const segment of segments) {
    boundaries[segment.start]++;
    boundaries[segment.end]--;
  }
  let active = 0;
  let minutes = 0;
  for (let minute = 0; minute < duration; minute++) {
    active += boundaries[minute];
    if (active > 1) minutes++;
  }
  return minutes;
}

export function HabitBlocks(props: HabitBlocksProps) {
  return <Routine key={props.date} {...props} />;
}

function Routine({ date, compact = false, expanded = false, onToggleExpanded, onChanged }: HabitBlocksProps) {
  const titleId = useId();
  const [data, setData] = useState<{ habits: HabitStatus[]; window: RoutineWindow } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [action, setAction] = useState<RoutineAction | null>(null);
  const [preview, setPreview] = useState<RoutinePreview | null>(null);
  const [pending, setPending] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const lock = useRef(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setLoadError("");
    try {
      const [habits, window] = await Promise.all([getHabitsForDay(date), getRoutineWindow()]);
      if (id === request.current) setData({ habits, window });
    } catch (e) {
      if (id === request.current) setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, [date]);

  useEffect(() => {
    void load();
    const sync = (event: Event) => { if ((event as CustomEvent<string>).detail !== titleId) void load(); };
    window.addEventListener(ROUTINE_UPDATED, sync);
    return () => {
      ++request.current;
      window.removeEventListener(ROUTINE_UPDATED, sync);
    };
  }, [load, titleId]);

  function changed() {
    setAction(null);
    window.dispatchEvent(new Event(ROUTINE_UPDATED));
    onChanged?.();
  }

  async function mutate(operation: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setActionError("");
    try {
      await operation();
      await load();
      onChanged?.();
      window.dispatchEvent(new CustomEvent(ROUTINE_UPDATED, { detail: titleId }));
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e));
    } finally {
      lock.current = false;
      setPending(false);
    }
  }

  const layout = useMemo(() => data && routineLayout(data.habits, data.window), [data]);
  const breakdown = useMemo(() => {
    if (!data || !preview) return layout;
    const block: HabitStatus = {
      id: "routine-drag-preview", name: "", done: false, streak: 0, color: "slate",
      ...preview.habit, time_min: preview.startMin, duration_min: preview.durationMin,
    };
    return routineLayout([...data.habits.filter(habit => habit.id !== preview.habit?.id), block], data.window);
  }, [data, layout, preview]);
  const habits = data?.habits ?? [];
  const planningWindow = data?.window;
  const visibleIds = new Set(layout?.segments.map(segment => segment.habit.id));
  const visible = habits.filter(habit => visibleIds.has(habit.id));
  const outside = habits.filter(habit => !visibleIds.has(habit.id));
  const done = visible.filter(habit => habit.done).length;
  const overlap = breakdown && planningWindow ? overlappingMinutes(breakdown.segments, planningWindow.durationMin) : 0;
  const longest = breakdown?.gaps.reduce<(typeof breakdown.gaps)[number] | undefined>((best, gap) =>
    !best || gap.end - gap.start > best.end - best.start ? gap : best, undefined);

  function create(start: number, duration: number) {
    setAction({ type: "create", start, duration, color: BLOCK_COLORS[habits.length % BLOCK_COLORS.length].id });
  }

  function add() {
    if (!planningWindow || !layout) return;
    const firstGap = layout.gaps[0];
    create(clockMinute(planningWindow.startMin + (firstGap?.start ?? 0)),
      Math.min(30, firstGap ? firstGap.end - firstGap.start : planningWindow.durationMin));
  }

  function check(habit: HabitStatus) {
    return mutate(() => setHabitCheck(date, habit.id, !habit.done));
  }

  function reorder(source: string, target: string) {
    if (source === target || pending) return;
    const ids = habits.map(habit => habit.id);
    const from = ids.indexOf(source);
    const to = ids.indexOf(target);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1);
    ids.splice(to, 0, source);
    void mutate(() => reorderHabits(ids));
  }

  function listRow(habit: HabitStatus) {
    const color = BLOCK_COLORS.find(option => option.id === habit.color);
    return <li key={habit.id} className={"routine-row" + (habit.done ? " is-done" : "") + (dropTarget === habit.id ? " is-drop-target" : "")}
      style={{ "--routine-color": color ? "var(--routine-" + color.id + ")" : colorHex(habit.color) } as CSSProperties}
      onDragOver={event => {
        if (!dragging || dragging === habit.id) return;
        event.preventDefault();
        setDropTarget(habit.id);
      }}
      onDrop={event => {
        event.preventDefault();
        if (event.dataTransfer.getData(DRAG_FORMAT) === dragging && dragging) reorder(dragging, habit.id);
        setDragging(null);
        setDropTarget(null);
      }}>
      <button type="button" className="routine-check" role="checkbox" disabled={pending} aria-checked={habit.done}
        aria-label={(habit.done ? "Uncheck " : "Complete ") + habit.name} onClick={() => void check(habit)}>
        {habit.done && <Check size={13} strokeWidth={2.6} />}
      </button>
      <button type="button" className="routine-row-edit" onClick={() => setAction({ type: "edit", habit })} aria-label={"Edit block " + habit.name}>
        <span className="routine-row-main"><strong>{habit.name}</strong><small>{rangeLabel(habit.time_min, habit.duration_min)}</small></span>
        <span className="routine-length">{fmtDuration(habit.duration_min)}</span>
      </button>
      {habits.length > 1 && <button type="button" draggable={!pending} className="routine-grip"
        aria-label={"Move " + habit.name + " earlier or later using the arrow keys"} title="Drag to swap time slots, or use the up and down arrows"
        onDragStart={event => {
          event.dataTransfer.setData(DRAG_FORMAT, habit.id);
          event.dataTransfer.effectAllowed = "move";
          setDragging(habit.id);
        }}
        onDragEnd={() => { setDragging(null); setDropTarget(null); }}
        onKeyDown={event => {
          if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
          event.preventDefault();
          const other = habits[habits.indexOf(habit) + (event.key === "ArrowUp" ? -1 : 1)];
          if (other) reorder(habit.id, other.id);
        }}><GripVertical size={14} /></button>}
    </li>;
  }

  return (
    <section className={"routine" + (compact ? " routine-compact" : "")} aria-labelledby={titleId} data-testid="habits-block">
      <header className="routine-header">
        <div className="routine-heading">
          <h2 id={titleId}>Daily routine</h2>
          <p><Repeat2 size={13} aria-hidden="true" /> Repeats every day</p>
        </div>
        <div className="routine-actions">
          {planningWindow && <button type="button" className="routine-window-button" onClick={() => setAction({ type: "window", window: planningWindow })}
            aria-label={"Edit planning window, " + rangeLabel(planningWindow.startMin, planningWindow.durationMin)}>
            <Clock3 size={14} aria-hidden="true" />
            <span>{planningWindow.durationMin === DAY_MINUTES ? "Full day" : rangeLabel(planningWindow.startMin, planningWindow.durationMin)}</span>
            <ChevronDown size={12} aria-hidden="true" />
          </button>}
          <button className="routine-add" type="button" onClick={add} disabled={!data} data-testid="routine-add">
            <Plus size={15} /><span>Add block</span>
          </button>
          {onToggleExpanded && <button type="button" className="routine-window-button" aria-expanded={expanded} onClick={onToggleExpanded}>
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            <span>{expanded ? "Exit expanded view" : "Expand timetable"}</span>
          </button>}
        </div>
      </header>
      {loadError && <div className="routine-error" role="alert">Couldn't load your routine. <button onClick={() => void load()}>Retry</button></div>}
      {!data && !loadError && <p className="routine-note" role="status">Loading routine.</p>}
      {data && planningWindow && breakdown && <>
        {!compact && <div className="routine-quick-windows" role="group" aria-label="Quick planning windows">
          {TIME_WINDOWS.map(({ label, startMin, durationMin }) => <button type="button" key={label}
            disabled={pending}
            aria-pressed={planningWindow.startMin === startMin && planningWindow.durationMin === durationMin}
            onClick={() => void mutate(async () => { await setRoutineWindow(startMin, durationMin); })}>{label}</button>)}
        </div>}
        <RoutineTimeline habits={habits} window={planningWindow} compact={compact} pending={pending} isToday={date === todayKey()}
          onCreate={create} onEdit={habit => setAction({ type: "edit", habit })} onCheck={check} onPreview={setPreview}
          onUpdate={(habit, startMin, durationMin) => mutate(() => updateHabit(habit.id, { timeMin: startMin, durationMin }))} />
        {!!actionError && <p className="routine-error" role="alert">{actionError}</p>}
        <p className="routine-hint" data-testid={!habits.length ? "habits-empty-state" : undefined}>
          {habits.length ? "Drag blank space to add a block. Pull either grip to resize." : "Click or drag on the schedule to add your first block."}
        </p>
        <section className={"routine-summary" + (preview ? " is-preview" : "")} aria-label="Time breakdown" data-testid="routine-summary">
          <header><h3>Time breakdown</h3>{preview && <strong className="routine-preview-label">Live preview</strong>}
            <span data-testid="routine-window-duration">{fmtDuration(planningWindow.durationMin)} window</span></header>
          <dl className="routine-stats" data-testid="habits-progress-card">
            <div><dt>Planned</dt><dd data-testid="routine-planned">{fmtDuration(breakdown.planned)}</dd></div>
            <div><dt>Free</dt><dd data-testid="routine-free">{fmtDuration(breakdown.free)}</dd></div>
            <div><dt>Completed</dt><dd data-testid="routine-done">{done}<small> / {visible.length}</small></dd></div>
          </dl>
          <dl className="routine-details">
            <div><dt>Longest free stretch</dt><dd data-testid="routine-longest-gap">{longest ? <>
              <span>{rangeLabel(planningWindow.startMin + longest.start, longest.end - longest.start)}</span>
              <strong>{fmtDuration(longest.end - longest.start)}</strong>
            </> : <strong>{fmtDuration(0)}</strong>}</dd></div>
            {overlap > 0 && <div><dt title="Time covered by two or more blocks">Overlapping time</dt><dd data-testid="routine-overlap">{fmtDuration(overlap)}</dd></div>}
          </dl>
        </section>
        {outside.length > 0 && <section className="routine-outside" data-testid="routine-outside">
          <h3>Outside this window <span>{outside.length}</span></h3><ul className="routine-list">{outside.map(listRow)}</ul>
        </section>}
        {visible.length > 0 && <details className="routine-agenda">
          <summary><ChevronDown size={14} aria-hidden="true" />Block list <span>{visible.length}</span></summary>
          <ul className="routine-list">{visible.map(listRow)}</ul>
        </details>}
      </>}
      {action && <RoutineDialog key={action.type} action={action} onChangeAction={setAction}
        onClose={() => setAction(null)} onSaved={changed} />}
    </section>
  );
}

export default HabitBlocks;
