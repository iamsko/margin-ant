import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { Check, ChevronRight, Plus, X } from "lucide-react";
import {
  MONTHS, formatRange, formatTime, fromKey, isWeekend, isoWeek, layoutDay, monthGrid, weekDays,
  type CalEvent, type CalendarPrefs, type ColorId, type Occurrence,
} from "./calendarModel";
import { dragTimes, inAllDayRow, monthCapacity, shiftTimes, visibleMonth } from "./plannerModel";

export type NewDraft = { kind?: "reminder"; date: string; endDate?: string; allDay: boolean; start?: number | null; end?: number | null };

type ViewProps = {
  occ: Map<string, Occurrence[]>;
  prefs: CalendarPrefs;
  today: string;
  cursor: string;
  selected: string;
  colorOf: (event: CalEvent) => ColorId;
  fresh?: string | null;
  onSelectDay: (day: string) => void;
  onOpenWeek: (day: string) => void;
  onNew: (draft: NewDraft) => void;
  onOpen: (occ: Occurrence) => void;
  onMove: (occ: Occurrence, date: string, start?: number | null, end?: number | null) => void;
  onToggleDone: (occ: Occurrence) => void;
};

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayLabel = (day: string) => fromKey(day).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
const caption = (o: Occurrence, hour24: boolean) => `${o.event.title} · ${formatRange(o.event, hour24)}${o.event.location ? " · " + o.event.location : ""}`;

// Keep gestures inside the originating planner, even when several are tiled together.
function useGesture() {
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  return (e: ReactPointerEvent, move: (ev: PointerEvent, day: string | null) => void, finish: (moved: boolean, day: string | null) => void, reset: () => void) => {
    if (e.button || !e.isPrimary || active.current) return;
    e.stopPropagation();
    const sheet = e.currentTarget.closest(".cal-sheet");
    const abort = new AbortController();
    active.current = abort;
    const options = { signal: abort.signal };
    let moved = false;
    const over = (ev: PointerEvent) => {
      const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>("[data-day]");
      return hit && sheet?.contains(hit) ? hit.dataset.day ?? null : null;
    };
    const cancel = () => { abort.abort(); active.current = null; reset(); };
    window.addEventListener("pointermove", ev => {
      if (ev.pointerId !== e.pointerId || (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 4)) return;
      moved = true;
      move(ev, over(ev));
    }, options);
    window.addEventListener("pointerup", ev => {
      if (ev.pointerId !== e.pointerId) return;
      cancel();
      finish(moved, over(ev));
    }, options);
    window.addEventListener("keydown", ev => { if (ev.key === "Escape") cancel(); }, options);
    window.addEventListener("pointercancel", cancel, options);
    window.addEventListener("blur", cancel, options);
  };
}

function useChips(p: ViewProps) {
  const gesture = useGesture();
  const [drag, setDrag] = useState<{ key: string; over: string | null } | null>(null);
  const chip = (o: Occurrence, fullTime = false, stacked = false) => (
    <div key={o.key} className="cal-chip" data-stacked={stacked || undefined} data-color={p.colorOf(o.event)} data-kind={o.event.kind ?? "event"}
      data-done={o.done} data-dragging={drag?.key === o.key || undefined} data-fresh={p.fresh === o.event.id || undefined}>
      {o.event.kind === "reminder" && <button type="button" className="cal-task-check" role="checkbox"
        aria-label={`Done: ${o.event.title}`} aria-checked={o.done} title={o.done ? "Mark incomplete" : "Mark complete"}
        onClick={() => p.onToggleDone(o)}><i>{o.done && <Check size={12} strokeWidth={3} />}</i></button>}
      <button type="button" className="cal-chip-body"
        aria-label={caption(o, p.prefs.hour24)} title={caption(o, p.prefs.hour24)}
        onPointerDown={e => gesture(e, (_, over) => setDrag({ key: o.key, over }), (moved, day) => {
          if (!moved) p.onOpen(o);
          else if (day && day !== o.date) p.onMove(o, day);
        }, () => setDrag(null))}
        onClick={ev => { if (ev.detail === 0) p.onOpen(o); }}>
        <strong>{o.event.title}</strong>
        {!o.event.allDay && o.event.start !== null && <time>{fullTime ? formatRange(o.event, p.prefs.hour24) : formatTime(o.event.start, p.prefs.hour24)}</time>}
        {o.event.location && <small>{o.event.location}</small>}
      </button>
    </div>
  );
  return { chip, over: drag?.over };
}

function DayEvents({ p, day, close }: { p: ViewProps; day: string; close: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const events = p.occ.get(day) ?? [];
  useEffect(() => {
    el.current?.focus({ preventScroll: true });
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, []);
  return <div className="cal-peek-shade" onPointerDown={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="cal-peek" ref={el} tabIndex={-1} role="dialog" aria-label={dayLabel(day)}>
      <header><strong>{dayLabel(day)}</strong>
        <button type="button" className="cal-icon" aria-label="Close events" onClick={close}><X size={15} /></button>
      </header>
      {events.map(o => <div key={o.key} data-color={p.colorOf(o.event)} data-done={o.done}>
        {!o.event.id.startsWith("mod:") && <button type="button" role="checkbox" aria-label={`Done: ${o.event.title}`}
          aria-checked={o.done} onClick={() => p.onToggleDone(o)}>{o.done && <Check size={12} />}</button>}
        <button type="button" className="cal-peek-title" onClick={() => { close(); p.onOpen(o); }}>
          {o.event.title}<small>{formatRange(o.event, p.prefs.hour24)} {o.event.location}</small>
        </button>
      </div>)}
      <button type="button" className="cal-peek-add" onClick={() => { close(); p.onNew({ date: day, allDay: true, kind: "reminder" }); }}>
        <Plus size={14} />New reminder
      </button>
    </div>
  </div>;
}

export function MonthView(p: ViewProps) {
  const c = fromKey(p.cursor);
  const days = visibleMonth(p.cursor, p.prefs.weekStart);
  const weeks = days.length / 7;
  const body = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ height: 0, width: 0 });
  const [range, setRange] = useState<[string, string] | null>(null);
  const [moreDay, setMoreDay] = useState<string | null>(null);
  const chips = useChips(p);
  const gesture = useGesture();

  useLayoutEffect(() => {
    const el = body.current!;
    const ro = new ResizeObserver(() => setSize({ height: el.clientHeight, width: el.clientWidth }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => setMoreDay(null), [p.cursor]);
  const headers = Array.from({ length: 7 }, (_, i) => (i + p.prefs.weekStart) % 7);
  const compact = p.prefs.density === "compact";
  const rowHeight = size.height / weeks;
  const dots = size.width < 535 || rowHeight < 58;

  function pressCell(e: ReactPointerEvent<HTMLDivElement>, day: string) {
    if ((e.target as Element).closest("button, .cal-chip")) return;
    gesture(e, (_, over) => setRange(over ? (day < over ? [day, over] : [over, day]) : null),
      (moved, to) => {
        if (!moved) p.onNew({ date: day, allDay: true, kind: "reminder" });
        else if (to && to !== day) p.onNew({ date: day < to ? day : to, endDate: day < to ? to : day, allDay: true });
      }, () => setRange(null));
  }

  return (
    <div className="cal-month" data-compact={compact} data-dots={dots} data-weeknumbers={p.prefs.weekNumbers}>
      <div className="cal-month-head" aria-hidden="true">
        {p.prefs.weekNumbers && <span>Wk</span>}
        {headers.map(d => <span key={d} data-weekend={d === 0 || d === 6}>{WEEKDAY[d]}</span>)}
      </div>
      <div className="cal-month-body" ref={body} style={{ gridTemplateRows: `repeat(${weeks}, minmax(42px, 1fr))` }}
        role="grid" aria-label={`${MONTHS[c.getMonth()]} ${c.getFullYear()}`}>
        {Array.from({ length: weeks }, (_, row) => (
          <div className="cal-month-row" role="row" key={row}>
            {p.prefs.weekNumbers && <span className="cal-wk">{isoWeek(days[row * 7 + (p.prefs.weekStart ? 0 : 1)])}</span>}
            {days.slice(row * 7, row * 7 + 7).map(day => {
              const list = p.occ.get(day) ?? [];
              const { shown, more } = monthCapacity(list.length, rowHeight - 34, compact);
              // Use spare height for due times before truncating a reminder's title.
              const spare = rowHeight - 34 - shown * 25 - (more ? 19 : 0);
              const stacked = compact ? [] : list.slice(0, shown)
                .filter(o => !o.event.allDay && o.event.start !== null)
                .sort((a, b) => b.event.title.length - a.event.title.length)
                .slice(0, Math.max(0, Math.floor(spare / 14)));
              const d = fromKey(day);
              return (
                <div key={day} role="gridcell" data-day={day} className="cal-cell"
                  data-outside={d.getMonth() !== c.getMonth()} data-today={day === p.today}
                  data-selected={day === p.selected} data-weekend={isWeekend(day)}
                  data-in-range={!!range && day >= range[0] && day <= range[1]} data-drop={chips.over === day}
                  aria-selected={day === p.selected}
                  onPointerDown={e => pressCell(e, day)}
                  >
                  <div className="cal-cell-head">
                    <button type="button" className="cal-daynum" aria-label={`Week of ${dayLabel(day)}`}
                      title="Open week" onClick={() => p.onOpenWeek(day)}>{d.getDate()}</button>
                    {!dots && <button type="button" className="cal-cell-add" aria-label={`New reminder on ${day}`}
                      title="New reminder" onClick={() => p.onNew({ date: day, allDay: true, kind: "reminder" })}><Plus size={14} /></button>}
                  </div>
                  {dots ? list.length > 0 && <button type="button" className="cal-dots"
                    aria-label={`${list.length} events on ${day}`} onClick={() => setMoreDay(day)}>
                    {list.slice(0, 3).map(o => <i key={o.key} data-color={p.colorOf(o.event)} />)}
                    {list.length > 3 && <span>+</span>}
                  </button> : <>
                    {list.slice(0, shown).map(o => chips.chip(o, false, stacked.includes(o)))}
                    {more > 0 && <button type="button" className="cal-more" onClick={() => setMoreDay(day)}>+{more} more</button>}
                  </>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {moreDay && <DayEvents p={p} day={moreDay} close={() => setMoreDay(null)} />}
    </div>
  );
}

/** Dated tasks stay together even when no times have been assigned. */
export function WeekCards(p: ViewProps & { days: string[] }) {
  const chips = useChips(p);
  const strip = useRef<HTMLDivElement>(null);
  const [peek, setPeek] = useState<string | null>(null);
  const first = p.days[0];
  useLayoutEffect(() => {
    setPeek(null);
    const el = strip.current!;
    const col = el.querySelector<HTMLElement>("[data-selected=true]");
    if (col) el.scrollLeft = col.offsetLeft - (el.clientWidth - col.offsetWidth) / 2;
  }, [first, p.selected]);
  return <div className="cal-week-cards" ref={strip}>
    {p.days.map(day => {
      const d = fromKey(day);
      const list = p.occ.get(day) ?? [];
      return <section key={day} className="cal-week-column" data-day={day} data-today={p.today === day}
        aria-label={dayLabel(day)} data-selected={p.selected === day} data-drop={chips.over === day}>
        <header>
          <button type="button" className="cal-week-label" onClick={() => setPeek(day)} title={dayLabel(day)}>
            <span>{WEEKDAY[d.getDay()]}</span><strong>{d.getDate()}</strong>
          </button>
          <button type="button" className="cal-icon" aria-label={`New reminder on ${day}`} title="Add reminder"
            onClick={() => p.onNew({ date: day, allDay: true, kind: "reminder" })}><Plus size={15} /></button>
        </header>
        <div className="cal-week-stack">
          {list.map(o => chips.chip(o, true))}
          <button type="button" className="cal-week-add" aria-label={`Add to ${dayLabel(day)}`}
            onClick={() => p.onNew({ date: day, allDay: true, kind: "reminder" })}><Plus size={13} /> Add</button>
        </div>
      </section>;
    })}
    {peek && <DayEvents p={p} day={peek} close={() => setPeek(null)} />}
  </div>;
}

// The main scroll area owns both axes so headers and the time scale never drift.
const HOUR = 72;
type Ghost = { day: string; start: number; end: number; key?: string };
export function WeekView(p: ViewProps & { days: string[] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const [peek, setPeek] = useState<string | null>(null);
  const chips = useChips(p);
  const gesture = useGesture();
  const first = p.days[0];
  const hour24 = p.prefs.hour24;
  const grouped = p.days.map(day => {
    const items = p.occ.get(day) ?? [];
    const placed = layoutDay(items.filter(o => !inAllDayRow(o)));
    return { day, placed, allDay: items.filter(inAllDayRow) };
  });

  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 30_000); return () => window.clearInterval(t); }, []);
  useLayoutEffect(() => {
    setPeek(null);
    const el = scroller.current!;
    const earliest = Math.min(...grouped.flatMap(g => g.placed.map(o => o.top)), 8 * 60);
    el.scrollTop = Math.max(0, (earliest - 30) / 60 * HOUR);
    const col = el.querySelector<HTMLElement>(".cal-col[data-selected=true]");
    if (col) el.scrollLeft = Math.max(0, col.offsetLeft - (el.clientWidth - col.offsetWidth) / 2);
  }, [first]);
  useLayoutEffect(() => {
    if (!p.fresh) return;
    scroller.current?.querySelector<HTMLElement>(".cal-block[data-fresh]")?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [p.fresh]);

  function pressColumn(e: ReactPointerEvent<HTMLDivElement>, day: string) {
    if (e.button || !e.isPrimary || (e.target as Element).closest("button")) return;
    const col = e.currentTarget;
    const at = (y: number) => (y - col.getBoundingClientRect().top) / HOUR * 60;
    const anchor = at(e.clientY);
    let times = dragTimes(anchor);
    setGhost({ day, ...times });
    gesture(e, ev => {
      times = dragTimes(anchor, at(ev.clientY));
      setGhost({ day, ...times });
    }, () => p.onNew({ date: day, allDay: false, ...times }), () => setGhost(null));
  }

  function pressBlock(e: ReactPointerEvent, o: Occurrence, resize: boolean) {
    const ev = o.event, start = ev.start!, end = ev.end ?? start + 60;
    const scrollerY = scroller.current!.scrollTop;
    let times = { start, end };
    gesture(e, (pointer, over) => {
      const offset = pointer.clientY - e.clientY + scroller.current!.scrollTop - scrollerY;
      times = shiftTimes(start, end, offset / HOUR * 60, resize);
      setGhost({ day: resize ? o.date : over ?? o.date, ...times, key: o.key });
    }, (moved, over) => {
      if (!moved) p.onOpen(o);
      else if (resize || over) p.onMove(o, resize ? o.date : over!, times.start, times.end);
    }, () => setGhost(null));
  }

  const nowMin = now.getHours() * 60 + now.getMinutes();
  return (
    <div className="cal-time" ref={scroller} style={{ "--hour": `${HOUR}px` } as CSSProperties}>
      <div className="cal-time-grid">
        <div className="cal-time-head">
          <span className="cal-gutter">{p.prefs.weekNumbers ? `W${isoWeek(p.days[p.prefs.weekStart ? 0 : 1])}` : ""}</span>
          {p.days.map(day => {
            const d = fromKey(day);
            return <button type="button" key={day} className="cal-time-day" data-day={day} data-today={day === p.today}
              data-selected={day === p.selected} aria-label={dayLabel(day)} title="Show events"
              onClick={() => { p.onSelectDay(day); setPeek(day); }}>
              <span>{WEEKDAY[d.getDay()]}</span><strong>{d.getDate()}</strong>
            </button>;
          })}
          <span className="cal-gutter cal-all-label">Tasks<br />All day</span>
          {grouped.map(({ day, allDay }) => (
            <div key={"all-" + day} className="cal-allday-cell" data-day={day} data-drop={chips.over === day}
              onDoubleClick={e => { if (!(e.target as Element).closest("button")) p.onNew({ date: day, allDay: true, kind: "reminder" }); }}>
              {allDay.slice(0, 2).map(o => chips.chip(o))}
              {allDay.length > 2 && <button type="button" className="cal-more" onClick={() => setPeek(day)}>+{allDay.length - 2} more</button>}
              {!allDay.length && <button type="button" className="cal-all-add" aria-label={`New reminder on ${day}`}
                onClick={() => p.onNew({ date: day, allDay: true, kind: "reminder" })}><Plus size={13} /></button>}
            </div>
          ))}
        </div>
        <div className="cal-time-body">
          <div className="cal-hours" aria-hidden="true">
            {Array.from({ length: 24 }, (_, h) => <span key={h} style={{ top: h * HOUR }}>{formatTime(h * 60, hour24)}</span>)}
          </div>
          {grouped.map(({ day, placed }) => (
            <div key={day} className="cal-col" data-day={day} data-selected={day === p.selected}
              data-today={day === p.today} data-weekend={isWeekend(day)} onPointerDown={e => pressColumn(e, day)}>
              {placed.map(({ occ: o, top, bottom, column, columns }) => {
                const height = (bottom - top) / 60 * HOUR - 2;
                return (
                  <button type="button" key={o.key} className="cal-block" data-color={p.colorOf(o.event)}
                    data-done={o.done} data-moving={ghost?.key === o.key || undefined} data-fresh={p.fresh === o.event.id || undefined}
                    data-short={height < 41} data-medium={height < 70} title={caption(o, hour24)} aria-label={caption(o, hour24)}
                    style={{ top: Math.min(top / 60 * HOUR + 1, HOUR * 24 - 16), height: Math.max(15, height),
                      left: `calc(${column / columns * 100}% + 1px)`, width: `calc(${100 / columns}% - 2px)` }}
                    onPointerDown={e => pressBlock(e, o, false)} onClick={e => { if (!e.detail) p.onOpen(o); }}>
                    <strong>{o.event.title}</strong>
                    <span>{formatRange(o.event, hour24)}</span>
                    {height > 60 && o.event.location && <small>{o.event.location}</small>}
                    <i className="cal-block-resize" title="Drag to resize" onPointerDown={e => pressBlock(e, o, true)} />
                  </button>
                );
              })}
              {ghost?.day === day && <div className="cal-ghost" style={{ top: ghost.start / 60 * HOUR, height: (ghost.end - ghost.start) / 60 * HOUR }}>
                {formatTime(ghost.start, hour24)} – {formatTime(ghost.end, hour24)}
              </div>}
              {day === p.today && <div className="cal-now" style={{ top: nowMin / 60 * HOUR }} aria-hidden="true" />}
            </div>
          ))}
        </div>
      </div>
      {peek && <DayEvents p={p} day={peek} close={() => setPeek(null)} />}
    </div>
  );
}

export function YearView(p: ViewProps & { onOpenMonth: (key: string) => void }) {
  const year = fromKey(p.cursor).getFullYear();
  const [peek, setPeek] = useState<string | null>(null);
  useEffect(() => setPeek(null), [year]);
  const heads = weekDays(p.cursor, p.prefs.weekStart).map(d => WEEKDAY[fromKey(d).getDay()].slice(0, 2));
  return (
    <div className="cal-year">
      {MONTHS.map((name, m) => {
        const days = monthGrid(year, m, p.prefs.weekStart);
        const key = `${year}-${String(m + 1).padStart(2, "0")}`;
        const active = new Set(days.filter(day => day.startsWith(key))
          .flatMap(day => (p.occ.get(day) ?? []).map(o => o.event.id + "@" + o.startDate))).size;
        return (
          <section key={name} className="cal-year-month" data-current={p.today.startsWith(key)}>
            <button type="button" className="cal-year-name" onClick={() => p.onOpenMonth(key + "-01")}>
              {name}{active > 0 && <small>{active} {active === 1 ? "item" : "items"}</small>}<ChevronRight size={13} />
            </button>
            <div className="cal-year-grid">
              {heads.map(h => <span key={h} className="cal-year-head">{h}</span>)}
              {days.map(day => {
                if (!day.startsWith(key)) return <span key={day} />;
                const list = p.occ.get(day) ?? [];
                const label = `${dayLabel(day)}${list.length ? " · " + list.map(o => o.event.title).join(", ") : ""}`;
                return <button type="button" key={day} className="cal-year-day" data-today={day === p.today} data-weekend={isWeekend(day)}
                  data-color={list.length ? p.colorOf(list[0].event) : undefined} data-load={Math.min(list.length, 3)}
                  onClick={() => { p.onSelectDay(day); setPeek(day); }} aria-label={label} title={label}>
                  {fromKey(day).getDate()}
                </button>;
              })}
            </div>
          </section>
        );
      })}
      {peek && <DayEvents p={p} day={peek} close={() => setPeek(null)} />}
    </div>
  );
}
