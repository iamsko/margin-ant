import { AppSelect } from "./AppSelect";
import { confirmRemoval } from "./HoldDelete";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Bell, Check, Plus, Trash2, X } from "lucide-react";
import {
  BLOCK_COLORS,
  DAY_END,
  DAY_START,
  QUICK_BLOCKS,
  REMIND_OPTIONS,
  SNAP,
  clamp,
  colorHex,
  findSlot,
  fmtDuration,
  fmtHour,
  fmtTime,
  guidance,
  layoutBlocks,
  nowMinutes,
  planStats,
  snap,
  type PlanBlock,
} from "../lib/dayPlan";
import { ensureNotificationPermission } from "../lib/reminders";

const HOUR_PX = 64;
const TRACK_HEIGHT = ((DAY_END - DAY_START) / 60) * HOUR_PX;
const HOURS = Array.from({ length: (DAY_END - DAY_START) / 60 }, (_, i) => DAY_START / 60 + i);
const TIME_OPTIONS = Array.from(
  { length: (DAY_END - DAY_START) / SNAP + 1 },
  (_, i) => DAY_START + i * SNAP
);

const yOf = (minutes: number) => ((minutes - DAY_START) / 60) * HOUR_PX;

interface DayPlannerProps {
  blocks: PlanBlock[];
  isToday: boolean;
  onChange: (blocks: PlanBlock[]) => void;
}

interface DragState {
  id: string;
  mode: "move" | "resize";
  startY: number;
  origStart: number;
  origEnd: number;
  moved: boolean;
}

export function DayPlanner({ blocks, isToday, onChange }: DayPlannerProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusName, setFocusName] = useState(false);
  const [now, setNow] = useState(() => nowMinutes());
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef<DragState | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);

  // Focus the name field when a fresh, unnamed block is created.
  useEffect(() => {
    if (focusName && selectedId) nameRef.current?.focus();
  }, [focusName, selectedId]);

  useEffect(() => {
    const t = window.setInterval(() => setNow(nowMinutes()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  // Open scrolled to now (today) or to the first block.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const anchor = isToday
      ? clamp(nowMinutes() - 60, DAY_START, DAY_END)
      : blocks.length > 0
        ? Math.max(DAY_START, blocks[0].start - 30)
        : 8 * 60;
    el.scrollTop = Math.max(0, yOf(anchor));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isToday]);

  const layout = useMemo(() => layoutBlocks(blocks), [blocks]);
  const stats = useMemo(() => planStats(blocks), [blocks]);
  const read = useMemo(() => guidance(blocks, now, isToday), [blocks, now, isToday]);
  const selected = blocks.find((b) => b.id === selectedId) ?? null;

  const patch = (id: string, change: Partial<PlanBlock>) =>
    onChange(blocks.map((b) => (b.id === id ? { ...b, ...change } : b)));

  const addBlock = (start: number, end: number, name: string, color: PlanBlock["color"]) => {
    const block: PlanBlock = {
      id: crypto.randomUUID(),
      name,
      start,
      end,
      color,
      done: false,
      remind: null,
    };
    onChange([...blocks, block]);
    setSelectedId(block.id);
    setFocusName(name === "");
  };

  const onTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const minutes = DAY_START + ((e.clientY - rect.top) / HOUR_PX) * 60;
    const start = clamp(Math.floor(minutes / 30) * 30, DAY_START, DAY_END - 60);
    const color = BLOCK_COLORS[blocks.length % BLOCK_COLORS.length].id;
    addBlock(start, start + 60, "", color);
  };

  const onBlockDown = (e: ReactPointerEvent<HTMLDivElement>, block: PlanBlock) => {
    if ((e.target as HTMLElement).closest("[data-no-drag]")) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const resize = (e.target as HTMLElement).dataset.handle === "resize";
    drag.current = {
      id: block.id,
      mode: resize ? "resize" : "move",
      startY: e.clientY,
      origStart: block.start,
      origEnd: block.end,
      moved: false,
    };
    setSelectedId(block.id);
    setFocusName(false);
  };

  const onBlockMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.startY;
    if (Math.abs(dy) > 3) d.moved = true;
    if (!d.moved) return;
    const dm = snap((dy / HOUR_PX) * 60);
    if (d.mode === "move") {
      const dur = d.origEnd - d.origStart;
      const start = clamp(d.origStart + dm, DAY_START, DAY_END - dur);
      patch(d.id, { start, end: start + dur });
    } else {
      const end = clamp(d.origEnd + dm, d.origStart + SNAP, DAY_END);
      patch(d.id, { end });
    }
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const remove = async (id: string) => {
    if(!await confirmRemoval("Delete time block?"))return;
    onChange(blocks.filter((b) => b.id !== id));
    setSelectedId(null);
  };

  const addInAvailableTime = (name: string, minutes: number, color: PlanBlock["color"]) => {
    const from = isToday ? Math.max(now, DAY_START) : 9 * 60;
    const slot = findSlot(blocks, minutes, from);
    addBlock(slot.start, slot.end, name, color);
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: Math.max(0, yOf(slot.start) - 80), behavior: "smooth" });
  };

  const showNow = isToday && now >= DAY_START && now <= DAY_END;
  const dayProgress = clamp((now - DAY_START) / (DAY_END - DAY_START), 0, 1);

  return (
    <div className="plan-view" data-testid="day-planner">
      <div className="plan-scroll scroller" ref={scrollRef}>
        <div className="plan-canvas" style={{ height: TRACK_HEIGHT }}>
          {HOURS.map((h) => (
            <span key={h} className="plan-hour" style={{ top: yOf(h * 60) }}>
              {fmtHour(h)}
            </span>
          ))}

          <div
            className="plan-track"
            onClick={onTrackClick}
            data-testid="plan-track"
            style={{ ["--hour-px" as string]: `${HOUR_PX}px` }}
          >
            {blocks.map((b) => {
              const pos = layout.get(b.id) ?? { col: 0, cols: 1 };
              const height = Math.max(((b.end - b.start) / 60) * HOUR_PX - 3, 20);
              const isPast = isToday && b.end <= now;
              const isCurrent = isToday && b.start <= now && now < b.end;
              return (
                <div
                  key={b.id}
                  className={`plan-block${b.id === selectedId ? " is-selected" : ""}${b.done ? " is-done" : ""}${isPast ? " is-past" : ""}${isCurrent ? " is-current" : ""}`}
                  style={{
                    top: yOf(b.start),
                    height,
                    left: `${(pos.col / pos.cols) * 100}%`,
                    width: `calc(${100 / pos.cols}% - 4px)`,
                    ["--blk" as string]: colorHex(b.color),
                  }}
                  onPointerDown={(e) => onBlockDown(e, b)}
                  onPointerMove={onBlockMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  data-testid={`plan-block-${b.id}`}
                >
                  <button
                    type="button"
                    className="plan-block-content"
                    aria-label={`Edit ${b.name || "untitled block"}, ${fmtTime(b.start)} to ${fmtTime(b.end)}`}
                    onClick={() => { setSelectedId(b.id); setFocusName(false); }}
                  >
                    <span className="plan-block-name">{b.name || "Untitled"}</span>
                    {height >= 44 ? (
                      <span className="plan-block-time">
                        {fmtTime(b.start)} – {fmtTime(b.end)}
                        {b.remind !== null ? <Bell size={10} className="plan-block-bell" /> : null}
                      </span>
                    ) : null}
                  </button>
                  <button
                    type="button"
                    className="plan-block-check"
                    data-no-drag
                    aria-label={b.done ? "Mark as not done" : "Mark as done"}
                    onClick={(e) => {
                      e.stopPropagation();
                      patch(b.id, { done: !b.done });
                    }}
                  >
                    <Check size={12} />
                  </button>
                  <span className="plan-block-handle" data-handle="resize" aria-hidden="true" />
                </div>
              );
            })}

            {showNow ? (
              <div className="plan-now" style={{ top: yOf(now) }} aria-hidden="true">
                <span className="plan-now-dot" />
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <aside className="plan-side" aria-label="Day details">
        {selected ? (
          <div className="plan-panel" data-testid="plan-inspector">
            <div className="plan-panel-head">
              <span className="plan-eyebrow">Block</span>
              <button
                type="button"
                className="plan-icon-btn"
                aria-label="Close block details"
                onClick={() => setSelectedId(null)}
              >
                <X size={14} />
              </button>
            </div>

            <input
              className="plan-name-input"
              placeholder="Name this block"
              aria-label="Block name"
              value={selected.name}
              ref={nameRef}
              onChange={(e) => patch(selected.id, { name: e.target.value })}
              data-testid="plan-name"
            />

            <div className="plan-times">
              <label className="plan-field">
                <span>Start</span>
                <AppSelect
                  value={selected.start}
                  onChange={(e) => {
                    const start = Number(e.target.value);
                    patch(selected.id, {
                      start,
                      end: selected.end <= start ? Math.min(DAY_END, start + 30) : selected.end,
                    });
                  }}
                >
                  {TIME_OPTIONS.slice(0, -1).map((m) => (
                    <option key={m} value={m}>
                      {fmtTime(m)}
                    </option>
                  ))}
                </AppSelect>
              </label>
              <label className="plan-field">
                <span>End</span>
                <AppSelect
                  value={selected.end}
                  onChange={(e) =>
                    patch(selected.id, {
                      end: Math.max(Number(e.target.value), selected.start + SNAP),
                    })
                  }
                >
                  {TIME_OPTIONS.filter((m) => m > selected.start).map((m) => (
                    <option key={m} value={m}>
                      {m === DAY_END ? "12:00 am" : fmtTime(m)}
                    </option>
                  ))}
                </AppSelect>
              </label>
            </div>
            <p className="plan-duration">{fmtDuration(selected.end - selected.start)}</p>

            <label className="plan-field">
              <span>Reminder</span>
              <AppSelect
                value={selected.remind === null ? "none" : String(selected.remind)}
                onChange={(e) => {
                  const v = e.target.value === "none" ? null : Number(e.target.value);
                  patch(selected.id, { remind: v });
                  if (v !== null) void ensureNotificationPermission();
                }}
                data-testid="plan-remind"
              >
                {REMIND_OPTIONS.map((o) => (
                  <option key={o.label} value={o.value === null ? "none" : String(o.value)}>
                    {o.label}
                  </option>
                ))}
              </AppSelect>
            </label>

            <div className="plan-field">
              <span>Color</span>
              <div className="plan-swatches" role="radiogroup" aria-label="Block color">
                {BLOCK_COLORS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={selected.color === c.id}
                    aria-label={c.label}
                    title={c.label}
                    className={`plan-swatch${selected.color === c.id ? " is-active" : ""}`}
                    style={{ ["--blk" as string]: c.hex }}
                    onClick={() => patch(selected.id, { color: c.id })}
                  />
                ))}
              </div>
            </div>

            <div className="plan-panel-actions">
              <button
                type="button"
                className={`plan-pill-btn${selected.done ? " is-on" : ""}`}
                onClick={() => patch(selected.id, { done: !selected.done })}
              >
                <Check size={13} />
                {selected.done ? "Done" : "Mark done"}
              </button>
              <button
                type="button"
                className="plan-pill-btn is-quiet"
                onClick={() => remove(selected.id)}
                data-testid="plan-delete"
              >
                <Trash2 size={13} />
                Delete
              </button>
            </div>
          </div>
        ) : (
          <div className="plan-panel" data-testid="plan-now-panel">
            <span className="plan-eyebrow">{isToday ? "Now" : "Overview"}</span>
            {isToday ? <div className="plan-clock">{fmtTime(now)}</div> : null}

            <div className="plan-guide">
              <div className="plan-guide-headline">{read.headline}</div>
              <p className="plan-guide-detail">{read.detail}</p>
              {read.progress !== null ? (
                <div className="plan-bar" aria-hidden="true">
                  <span style={{ width: `${Math.round(read.progress * 100)}%` }} />
                </div>
              ) : null}
            </div>

            {isToday ? (
              <div className="plan-day-progress">
                <div className="plan-day-progress-label">
                  <span>Day</span>
                  <span>{Math.round(dayProgress * 100)}%</span>
                </div>
                <div className="plan-bar plan-bar-thin" aria-hidden="true">
                  <span style={{ width: `${Math.round(dayProgress * 100)}%` }} />
                </div>
              </div>
            ) : null}

            <dl className="plan-stats">
              <div>
                <dt>Planned</dt>
                <dd>{fmtDuration(stats.plannedMinutes)}</dd>
              </div>
              <div>
                <dt>Free</dt>
                <dd>{fmtDuration(stats.freeMinutes)}</dd>
              </div>
              <div>
                <dt>Done</dt>
                <dd>
                  {stats.done}/{stats.total}
                </dd>
              </div>
            </dl>

            <div className="plan-quick">
              <div className="plan-panel-head">
                <span className="plan-eyebrow">Quick add</span>
                <button type="button" className="plan-pill-btn" onClick={() => addInAvailableTime("", 30, "slate")}>
                  <Plus size={14} /> Add block
                </button>
              </div>
              <div className="plan-chips">
                {QUICK_BLOCKS.map((q) => (
                  <button
                    key={q.name}
                    type="button"
                    className="plan-chip"
                    style={{ ["--blk" as string]: colorHex(q.color) }}
                    onClick={() => addInAvailableTime(q.name, q.minutes, q.color)}
                  >
                    <span className="plan-chip-dot" />
                    {q.name}
                  </button>
                ))}
              </div>
            </div>

            <p className="plan-hint">
              Click the timeline to add a block. Drag to move it, pull its bottom edge to resize.
            </p>
          </div>
        )}
      </aside>
    </div>
  );
}
