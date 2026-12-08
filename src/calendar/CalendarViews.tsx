// The Calendar room's five views. They draw what the room hands them and report what the
// person does; the room owns the data and every change.
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Bell, CalendarDays, Check, Plus, Repeat as RepeatIcon, MapPin } from "lucide-react";
import {
  MONTHS, addDays, formatRange, formatTime, fromKey, isWeekend, isoWeek, layoutDay, monthGrid,
  type CalEvent, type CalendarPrefs, type ColorId, type Occurrence,
} from "./calendarModel";

export type NewDraft = { date: string; endDate?: string; allDay: boolean; start?: number | null; end?: number | null };

export type ViewProps = {
  occ: Map<string, Occurrence[]>;
  prefs: CalendarPrefs;
  today: string;
  cursor: string;
  colorOf: (event: CalEvent) => ColorId;
  /** Id of an event that was just added or changed. */
  fresh?: string | null;
  onSelectDay: (day: string) => void;
  onOpenDay: (day: string) => void;
  onNew: (draft: NewDraft) => void;
  onOpen: (occ: Occurrence) => void;
  onMove: (occ: Occurrence, date: string, start?: number | null, end?: number | null) => void;
  onToggleDone: (occ: Occurrence) => void;
};

const WEEKDAY_SHORT = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayAt = (x: number, y: number) =>
  (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>("[data-day]")?.dataset.day ?? null;

// ---------- Event chip ----------

/** All-day events are pills with a round icon. Timed ones are blocks: the words, then the time.
 *  `lines` is the room a timed block has for its words; 0 is one short row without the time. */
function Chip({ o, color, hour24, onPointerDown, dragging, weekStart = 1, fresh, lines = 0, named }: {
  o: Occurrence; color: ColorId; hour24: boolean; dragging?: boolean; weekStart?: 0 | 1; fresh?: string | null; lines?: 0 | 1 | 2;
  /** Always show the name, also on the later days of a long event. */
  named?: boolean;
  onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void;
}) {
  const e = o.event;
  const pill = isPill(o);
  return (
    <button type="button" className="cal-chip" data-kind={pill ? "pill" : "block"} data-lines={pill ? undefined : lines} data-color={color} data-done={o.done}
      data-open-start={!o.first} data-open-end={!o.last} data-dragging={dragging || undefined} data-fresh={fresh === e.id || undefined}
      onPointerDown={onPointerDown} onClick={ev => ev.stopPropagation()}
      title={`${e.title} · ${formatRange(e, hour24)}`}>
      {pill && (named || o.first) && <span className="cal-chip-icon" aria-hidden="true">{o.done ? <Check size={10} strokeWidth={3.5} /> : <CalendarDays size={10} strokeWidth={2.5} />}</span>}
      <span className="cal-chip-title">{named || o.first || fromKey(o.date).getDay() === weekStart ? e.title : "\u00a0"}</span>
      {!pill && lines > 0 && e.start !== null && <time>{formatTime(e.start, hour24)}</time>}
    </button>
  );
}
const isPill = (o: Occurrence) => o.event.allDay || o.event.date !== o.event.endDate;

/** Which of a day's events fit in this much height, and how tall each timed one may be. */
const ROW = 24, TIME_LINE = 15, WORD_LINE = 15, MORE = 20;
function fitChips(list: Occurrence[], height: number, compact: boolean): { shown: Occurrence[]; lines: (0 | 1 | 2)[] } {
  const row = compact ? 21 : ROW;
  const room = Math.max(1, Math.floor(height / row));
  const shown = list.length > room ? list.slice(0, Math.max(1, Math.floor((height - MORE) / row))) : list;
  const lines = shown.map((): 0 | 1 | 2 => 0);
  if (compact) return { shown, lines };
  let spare = height - shown.length * row - (shown.length < list.length ? MORE : 0);
  shown.forEach((o, i) => { if (!isPill(o) && spare >= TIME_LINE) { lines[i] = 1; spare -= TIME_LINE; } });
  shown.forEach((o, i) => { if (lines[i] === 1 && o.event.title.length > 12 && spare >= WORD_LINE) { lines[i] = 2; spare -= WORD_LINE; } });
  return { shown, lines };
}

/** Press, then either a click (open) or a drag to another day (move). */
function useChipDrag(onOpen: (o: Occurrence) => void, onDrop: (o: Occurrence, day: string) => void) {
  const [drag, setDrag] = useState<{ key: string; over: string | null } | null>(null);
  function start(e: ReactPointerEvent<HTMLElement>, o: Occurrence) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const x0 = e.clientX, y0 = e.clientY;
    let moving = false;
    const move = (ev: PointerEvent) => {
      if (!moving && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      moving = true;
      setDrag({ key: o.key, over: dayAt(ev.clientX, ev.clientY) });
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDrag(null);
      if (!moving) { onOpen(o); return; }
      const day = dayAt(ev.clientX, ev.clientY);
      if (day && day !== o.date) onDrop(o, day);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }
  return { drag, start };
}

// ---------- Month ----------

export function MonthView(p: ViewProps & { selected: string }) {
  const c = fromKey(p.cursor);
  const days = monthGrid(c.getFullYear(), c.getMonth(), p.prefs.weekStart);
  const body = useRef<HTMLDivElement>(null);
  const [bodyHeight, setBodyHeight] = useState(720);
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [overflow, setOverflow] = useState<{ day: string; x: number; y: number } | null>(null);
  const chips = useChipDrag(p.onOpen, (o, day) => p.onMove(o, day));

  useLayoutEffect(() => {
    const el = body.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBodyHeight(el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!overflow) return;
    const close = (e: PointerEvent) => { if (!(e.target as Element).closest(".cal-overflow")) setOverflow(null); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOverflow(null); } };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("pointerdown", close, true); window.removeEventListener("keydown", key, true); };
  }, [overflow]);

  // A last week that is all next month is left out, so the others are taller.
  const weeks = fromKey(days[35]).getMonth() === c.getMonth() ? 6 : 5;
  const headers = Array.from({ length: 7 }, (_, i) => (i + p.prefs.weekStart) % 7);
  const lo = range && (range.from < range.to ? range.from : range.to);
  const hi = range && (range.from < range.to ? range.to : range.from);

  function pressCell(e: ReactPointerEvent<HTMLDivElement>, day: string) {
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    setRange({ from: day, to: day });
    let to = day;
    const move = (ev: PointerEvent) => { const d = dayAt(ev.clientX, ev.clientY); if (d) { to = d; setRange({ from: day, to: d }); } };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setRange(null);
      if (to === day) p.onSelectDay(day);
      else p.onNew({ date: day < to ? day : to, endDate: day < to ? to : day, allDay: true });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  const thisWeek = new Set(Array.from({ length: 7 }, (_, i) => addDays(p.today, i - ((fromKey(p.today).getDay() - p.prefs.weekStart + 7) % 7))));

  return (
    <div className="cal-month" data-density={p.prefs.density} data-weeknumbers={p.prefs.weekNumbers}>
      <div className="cal-month-head" aria-hidden="true">
        {p.prefs.weekNumbers && <span className="cal-wk-head">Wk</span>}
        {headers.map(d => <span key={d} data-weekend={d === 0 || d === 6}>{WEEKDAY[d]}</span>)}
      </div>
      <div className="cal-month-body" ref={body} style={{ gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))`, maxHeight: weeks * 118 }} role="grid" aria-label={`${MONTHS[c.getMonth()]} ${c.getFullYear()}`}>
        {Array.from({ length: weeks }, (_, row) => (
          <div className="cal-month-row" role="row" key={row}>
            {p.prefs.weekNumbers && <span className="cal-wk">{isoWeek(days[row * 7 + (p.prefs.weekStart ? 0 : 1)])}</span>}
            {days.slice(row * 7, row * 7 + 7).map(day => {
              const list = fromKey(day).getMonth() === c.getMonth() ? p.occ.get(day) ?? [] : [];
              const { shown, lines } = fitChips(list, bodyHeight / weeks - 41, p.prefs.density === "compact");
              const more = list.length - shown.length;
              const d = fromKey(day);
              return (
                <div key={day} role="gridcell" data-day={day} className="cal-cell"
                  data-outside={d.getMonth() !== c.getMonth()} data-today={day === p.today}
                  data-selected={day === p.selected} data-weekend={isWeekend(day)} data-this-week={thisWeek.has(day)}
                  data-in-range={!!lo && day >= lo && day <= hi!} data-drop={chips.drag?.over === day}
                  aria-selected={day === p.selected}
                  onPointerDown={e => pressCell(e, day)}
                  onDoubleClick={e => { if (!(e.target as Element).closest("button")) p.onNew({ date: day, allDay: true }); }}>
                  <div className="cal-cell-head">
                    <button type="button" className="cal-daynum" title="Open day" onClick={() => p.onOpenDay(day)}>{d.getDate() === 1 ? `${MONTHS[d.getMonth()].slice(0, 3)} 1` : d.getDate()}</button>
                    <span className="cal-cell-tools">
                      <button type="button" aria-label={`New event on ${day}`} title="New event" onClick={() => p.onNew({ date: day, allDay: true })}><Plus size={13} /></button>
                    </span>
                  </div>
                  <div className="cal-cell-events">
                    {shown.map((o, i) => <Chip key={o.key} o={o} lines={lines[i]} color={p.colorOf(o.event)} hour24={p.prefs.hour24} weekStart={p.prefs.weekStart} fresh={p.fresh}
                      dragging={chips.drag?.key === o.key} onPointerDown={e => chips.start(e, o)} />)}
                    {more > 0 && <button type="button" className="cal-more"
                      onClick={e => { const r = (e.currentTarget.closest(".cal-cell") as HTMLElement).getBoundingClientRect(); setOverflow({ day, x: r.left, y: r.top }); }}>
                      {more} more</button>}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {overflow && (
        <div className="cal-overflow" style={{ left: Math.min(overflow.x - 8, window.innerWidth - 300), top: Math.min(overflow.y - 8, window.innerHeight - 380) }}>
          <header>
            <strong>{fromKey(overflow.day).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</strong>
            <button type="button" onClick={() => { setOverflow(null); p.onOpenDay(overflow.day); }}>Open day</button>
          </header>
          <div>
            {(p.occ.get(overflow.day) ?? []).map(o => <Chip key={o.key} o={o} lines={2} color={p.colorOf(o.event)} hour24={p.prefs.hour24} weekStart={p.prefs.weekStart} fresh={p.fresh}
              onPointerDown={e => { e.stopPropagation(); setOverflow(null); p.onOpen(o); }} />)}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- Week ----------

/** The week as a short list: one row a day, with its events side by side. */
export function WeekList(p: ViewProps & { days: string[] }) {
  const chips = useChipDrag(p.onOpen, (o, day) => p.onMove(o, day));
  return (
    <div className="cal-weeklist">
      {p.days.map(day => {
        const d = fromKey(day);
        return (
          <section key={day} className="cal-weekrow" data-day={day} data-today={day === p.today} data-drop={chips.drag?.over === day}
            onDoubleClick={e => { if (!(e.target as Element).closest("button")) p.onNew({ date: day, allDay: true }); }}>
            <button type="button" className="cal-weekrow-day" onClick={() => p.onOpenDay(day)} title="Open day">
              <strong>{d.getDate()}</strong><span>{WEEKDAY[d.getDay()]}</span>
            </button>
            <div className="cal-weekrow-events">
              {(p.occ.get(day) ?? []).map(o => <Chip key={o.key} o={o} lines={1} named color={p.colorOf(o.event)} hour24={p.prefs.hour24} weekStart={p.prefs.weekStart} fresh={p.fresh}
                dragging={chips.drag?.key === o.key} onPointerDown={e => chips.start(e, o)} />)}
            </div>
            <button type="button" className="cal-weekrow-add" aria-label={`New event on ${day}`} title="New event" onClick={() => p.onNew({ date: day, allDay: true })}><Plus size={15} /></button>
          </section>
        );
      })}
    </div>
  );
}

// ---------- Day ----------

const HOUR = 52;
const SNAP = 15;
const snap = (m: number) => Math.max(0, Math.min(24 * 60, Math.round(m / SNAP) * SNAP));

export function TimeGrid(p: ViewProps & { days: string[] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());
  const [ghost, setGhost] = useState<{ day: string; start: number; end: number; key?: string } | null>(null);
  const chips = useChipDrag(p.onOpen, (o, day) => p.onMove(o, day));

  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 30_000); return () => window.clearInterval(t); }, []);
  const first = p.days[0];
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const earliest = Math.min(...p.days.flatMap(d => (p.occ.get(d) ?? []).filter(o => !o.event.allDay).map(o => o.event.start ?? 1440)), 8 * 60);
    const target = p.days.includes(p.today) ? Math.min(now.getHours() * 60 - 90, earliest - 30) : earliest - 30;
    el.scrollTop = Math.max(0, target) / 60 * HOUR;
    // Only when the shown days change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first, p.days.length]);

  const minuteAt = (col: HTMLElement, y: number) => (y - col.getBoundingClientRect().top) / HOUR * 60;

  function pressColumn(e: ReactPointerEvent<HTMLDivElement>, day: string) {
    if (e.button !== 0 || (e.target as Element).closest(".cal-block")) return;
    const col = e.currentTarget;
    const anchor = Math.min(snap(minuteAt(col, e.clientY) - SNAP / 2), 24 * 60 - SNAP);
    let end = anchor + 60, moved = false;
    setGhost({ day, start: anchor, end });
    const move = (ev: PointerEvent) => {
      moved = true;
      end = Math.max(anchor + SNAP, snap(minuteAt(col, ev.clientY)));
      setGhost({ day, start: anchor, end });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setGhost(null);
      p.onNew({ date: day, allDay: false, start: anchor, end: moved ? end : Math.min(anchor + 60, 24 * 60 - 1) });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  function pressBlock(e: ReactPointerEvent<HTMLElement>, o: Occurrence, mode: "move" | "resize") {
    if (e.button !== 0) return;
    e.stopPropagation();
    const ev0 = o.event, x0 = e.clientX, y0 = e.clientY;
    const length = (ev0.end ?? ev0.start! + 60) - ev0.start!;
    let moved = false, day = o.date, start = ev0.start!, end = ev0.start! + length;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 4) return;
      moved = true;
      const delta = snap((ev.clientY - y0) / HOUR * 60 + 600) - 600;
      if (mode === "resize") { end = Math.max(ev0.start! + SNAP, Math.min(24 * 60, ev0.start! + length + delta)); }
      else {
        start = Math.max(0, Math.min(24 * 60 - length, ev0.start! + delta)); end = start + length;
        day = dayAt(ev.clientX, Math.min(ev.clientY, window.innerHeight - 4)) ?? day;
      }
      setGhost({ day, start, end, key: o.key });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setGhost(null);
      if (!moved) { p.onOpen(o); return; }
      p.onMove(o, day, start, Math.min(end, 24 * 60 - 1));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  const nowMin = now.getHours() * 60 + now.getMinutes();
  const hours = Array.from({ length: 24 }, (_, h) => h);
  const single = p.days.length === 1;

  return (
    <div className="cal-time" data-single={single} style={{ ["--cols" as string]: p.days.length }}>
      {!single && <div className="cal-time-head">
        <span className="cal-gutter">{p.prefs.weekNumbers ? `W${isoWeek(p.days[0])}` : ""}</span>
        {p.days.map(day => {
          const d = fromKey(day);
          return (
            <button type="button" key={day} className="cal-time-day" data-today={day === p.today} data-weekend={isWeekend(day)}
              onClick={() => p.onOpenDay(day)}>
              <span>{single ? d.toLocaleDateString(undefined, { weekday: "long" }) : WEEKDAY[d.getDay()]}</span>
              <strong>{d.getDate()}</strong>
            </button>
          );
        })}
      </div>}
      <div className="cal-allday">
        <span className="cal-gutter" />
        {p.days.map(day => (
          <div key={day} className="cal-allday-cell" data-day={day} data-drop={chips.drag?.over === day}
            onDoubleClick={e => { if (!(e.target as Element).closest("button")) p.onNew({ date: day, allDay: true }); }}>
            {(p.occ.get(day) ?? []).filter(o => o.event.allDay).map(o => <Chip key={o.key} o={o} color={p.colorOf(o.event)}
              hour24={p.prefs.hour24} weekStart={p.prefs.weekStart} fresh={p.fresh} dragging={chips.drag?.key === o.key} onPointerDown={e => chips.start(e, o)} />)}
          </div>
        ))}
      </div>
      <div className="cal-time-scroll" ref={scroller}>
        <div className="cal-time-body" style={{ height: 24 * HOUR }}>
          <div className="cal-hours" aria-hidden="true">
            {hours.map(h => <span key={h} style={{ top: h * HOUR }}>{h ? formatTime(h * 60, p.prefs.hour24) : ""}</span>)}
          </div>
          {p.days.map(day => {
            const placed = layoutDay(p.occ.get(day) ?? []);
            return (
              <div key={day} className="cal-col" data-day={day} data-today={day === p.today} data-weekend={isWeekend(day)}
                onPointerDown={e => pressColumn(e, day)}>
                {placed.map(({ occ: o, top, bottom, column, columns }) => {
                  const moving = ghost?.key === o.key;
                  const color = p.colorOf(o.event);
                  const height = Math.max(18, (bottom - top) / 60 * HOUR - 2);
                  return (
                    <div key={o.key} className="cal-block" data-color={color} data-done={o.done} data-moving={moving || undefined} data-fresh={p.fresh === o.event.id || undefined}
                      data-short={height < 38}
                      style={{ top: top / 60 * HOUR + 1, height, left: `calc(${column / columns * 100}% + 2px)`, width: `calc(${100 / columns}% - 5px)` }}
                      onPointerDown={e => pressBlock(e, o, "move")}>
                      <strong>{o.event.title}</strong>
                      <span>{formatRange(o.event, p.prefs.hour24)}{o.event.location ? ` · ${o.event.location}` : ""}</span>
                      <i className="cal-block-resize" onPointerDown={e => pressBlock(e, o, "resize")} />
                    </div>
                  );
                })}
                {ghost && ghost.day === day && (
                  <div className="cal-ghost" style={{ top: ghost.start / 60 * HOUR, height: Math.max(12, (ghost.end - ghost.start) / 60 * HOUR) }}>
                    {formatTime(ghost.start, p.prefs.hour24)} – {formatTime(ghost.end, p.prefs.hour24)}
                  </div>
                )}
                {day === p.today && <div className="cal-now" style={{ top: nowMin / 60 * HOUR }} aria-hidden="true" />}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------- Year ----------

export function YearView(p: ViewProps & { onOpenMonth: (key: string) => void }) {
  const year = fromKey(p.cursor).getFullYear();
  const heads = Array.from({ length: 7 }, (_, i) => WEEKDAY_SHORT[(i + p.prefs.weekStart) % 7]);
  return (
    <div className="cal-year">
      {MONTHS.map((name, m) => {
        const days = monthGrid(year, m, p.prefs.weekStart);
        const monthKey = `${year}-${String(m + 1).padStart(2, "0")}-01`;
        return (
          <section key={name} className="cal-year-month" data-current={fromKey(p.today).getFullYear() === year && fromKey(p.today).getMonth() === m}>
            <button type="button" className="cal-year-name" onClick={() => p.onOpenMonth(monthKey)}>{name}</button>
            <div className="cal-year-grid">
              {heads.map((h, i) => <span key={i} className="cal-year-head">{h}</span>)}
              {days.map(day => {
                const inMonth = fromKey(day).getMonth() === m;
                const count = inMonth ? (p.occ.get(day)?.length ?? 0) : 0;
                return inMonth ? (
                  <button type="button" key={day} className="cal-year-day" data-today={day === p.today} data-weekend={isWeekend(day)}
                    data-load={Math.min(count, 3)} onClick={() => p.onOpenDay(day)}
                    aria-label={`${day}${count ? `, ${count} event${count > 1 ? "s" : ""}` : ""}`}>
                    {fromKey(day).getDate()}
                  </button>
                ) : <span key={day} />;
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

// ---------- Agenda ----------

export function AgendaView(p: ViewProps & { from: string; days: number }) {
  const list = Array.from({ length: p.days }, (_, i) => addDays(p.from, i)).filter(d => (p.occ.get(d) ?? []).length);
  if (!list.length) {
    return <div className="cal-agenda-empty"><p>Nothing planned for the next {p.days} days.</p>
      <button type="button" onClick={() => p.onNew({ date: p.from, allDay: true })}><Plus size={14} /> New event</button></div>;
  }
  return (
    <div className="cal-agenda">
      {list.map(day => {
        const d = fromKey(day);
        return (
          <section key={day} className="cal-agenda-day" data-today={day === p.today}>
            <button type="button" className="cal-agenda-date" onClick={() => p.onOpenDay(day)}>
              <strong>{d.getDate()}</strong>
              <span>{d.toLocaleDateString(undefined, { weekday: "long" })}<small>{d.toLocaleDateString(undefined, { month: "short" })}</small></span>
            </button>
            <ul>
              {(p.occ.get(day) ?? []).map(o => (
                <li key={o.key} data-color={p.colorOf(o.event)} data-done={o.done}>
                  <button type="button" className="cal-check" role="checkbox" style={o.event.id.startsWith("mod:") ? { visibility: "hidden" } : undefined} aria-checked={o.done} aria-label={`Done: ${o.event.title}`}
                    onClick={() => p.onToggleDone(o)}>{o.done && <Check size={11} strokeWidth={3} />}</button>
                  <button type="button" className="cal-agenda-item" onClick={() => p.onOpen(o)}>
                    <time>{o.event.allDay ? "" : formatRange(o.event, p.prefs.hour24)}</time>
                    <span className="cal-agenda-title">{o.event.title}</span>
                    <span className="cal-agenda-meta">
                      {o.event.location && <><MapPin size={12} />{o.event.location}</>}
                      {o.event.repeat !== "none" && <RepeatIcon size={12} aria-label="Repeats" />}
                      {o.event.remind !== null && <Bell size={12} aria-label="Reminder" />}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
