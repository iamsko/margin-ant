// "Now": one quiet card. The time, how much is left of the day, week, month and year,
// how long until the weekend and the new year, and what is next on the calendar.
import { minutesText, routineMoment } from "./routineNow";
import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { describe, type Weather } from "./weather";
import { WeatherIcon, degrees } from "./WeatherBits";
import {
  addDays, formatRange, fromKey, isoWeek, occurrencesBetween, startOfWeek,
  type CalEvent, type CalendarDocument, type ColorId,
} from "./calendarModel";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
function midnight(key: string) { const d = fromKey(key); d.setHours(0, 0, 0, 0); return d.getTime(); }
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Plain words for a stretch of time: "2 hours 16 minutes", "4 days", "12 minutes". */
export function inWords(ms: number): string {
  if (ms <= 0) return "now";
  const d = Math.floor(ms / DAY), h = Math.floor(ms % DAY / HOUR), m = Math.floor(ms % HOUR / MIN);
  if (d >= 2) return plural(d, "day");
  if (d === 1) return h ? `1 day ${plural(h, "hour")}` : "1 day";
  if (h) return m ? `${plural(h, "hour")} ${plural(m, "minute")}` : plural(h, "hour");
  return m ? plural(m, "minute") : "less than a minute";
}

function Progress({ label, value, note }: { label: string; value: number; note: string }) {
  const [shown, setShown] = useState(0);
  useEffect(() => { const t = window.setTimeout(() => setShown(value), 60); return () => window.clearTimeout(t); }, [value]);
  return (
    <div className="now-row">
      <span className="now-row-label">{label}</span>
      <span className="now-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} aria-label={`${label}: ${Math.round(value * 100)}% done`}>
        <i style={{ transform: `scaleX(${shown})` }} />
      </span>
      <span className="now-row-note">{note}</span>
    </div>
  );
}

export function NowPanel({ doc, today, hour24, weekStart, onClose, onOpen, weather }: {
  weather: Weather | null; doc: CalendarDocument; today: string; hour24: boolean; weekStart: 0 | 1; colorOf: (e: CalEvent) => ColorId;
  onClose: () => void; onOpen: (event: CalEvent, day: string) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  useEffect(() => {
    card.current?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" || e.key.toLowerCase() === "o") { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [onClose]);

  const date = new Date(now);
  const day0 = midnight(today);
  const week0 = midnight(startOfWeek(today, weekStart));
  const month0 = new Date(date.getFullYear(), date.getMonth(), 1).getTime();
  const month1 = new Date(date.getFullYear(), date.getMonth() + 1, 1).getTime();
  const year0 = new Date(date.getFullYear(), 0, 1).getTime();
  const year1 = new Date(date.getFullYear() + 1, 0, 1).getTime();
  const share = (a: number, b: number) => Math.min(1, Math.max(0, (now - a) / (b - a)));
  const daysAfter = (end: number) => Math.round((end - day0) / DAY) - 1;

  const dow = date.getDay();
  const weekend = dow === 0 || dow === 6;
  const saturday = midnight(addDays(today, (6 - dow + 7) % 7));
  const monday = midnight(addDays(today, dow === 0 ? 1 : 2));

  const minute = Math.floor(now / MIN);
  const ahead = useMemo(() => {
    const visible = doc.events.filter(e => !doc.calendars.find(c => c.id === e.calendarId)?.hidden);
    const list: { event: CalEvent; day: string; at: number; until: number }[] = [];
    for (const [day, occs] of occurrencesBetween(visible, today, addDays(today, 90))) for (const o of occs) {
      if (!o.first || o.done) continue;
      const base = midnight(day);
      const span = Math.round((midnight(o.event.endDate) - midnight(o.event.date)) / DAY);
      const at = o.event.allDay || o.event.start === null ? base : base + o.event.start * MIN;
      const until = o.event.allDay || o.event.end === null ? base + (span + 1) * DAY : base + o.event.end * MIN;
      list.push({ event: o.event, day, at, until });
    }
    const t = Date.now();
    return list.filter(u => u.until > t).sort((a, b) => a.at - b.at);
    // Recomputed each minute is plenty.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, today, minute]);
  const next = ahead.find(u => !u.event.allDay) ?? ahead[0];
  const later = ahead.filter(u => u !== next).slice(0, 4);

  const whenDay = (day: string) => day === today ? "Today" : day === addDays(today, 1) ? "Tomorrow"
    : fromKey(day).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" });

  const moment = routineMoment(doc.routine, date, hour24);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: !hour24 });
  const monthLeft = daysAfter(month1);
  const yearLeft = daysAfter(year1);
  const weekLeft = Math.round((week0 + 7 * DAY - day0) / DAY) - 1;

  return (
    <div className="now-scrim" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="now-card" ref={card} tabIndex={-1} role="dialog" aria-label="Now">
        <button type="button" className="cal-icon now-close" aria-label="Close" onClick={onClose}><X size={16} /></button>

        <header className="now-head">
          <time className="now-time" dateTime={date.toISOString()}>{time}</time>
          <p>{date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · Week {isoWeek(today)}</p>
          {weather && (
            <p className="now-weather">
              <WeatherIcon kind={weather.kind} day={weather.isDay} size={16} />
              <span>{degrees(weather.temp)} and {describe(weather).toLowerCase()} in {weather.place}</span>
              <span>High {degrees(weather.high)}, low {degrees(weather.low)}</span>
              <span>{now < weather.sunrise ? "Sunrise" : "Sunset"} {new Date(now < weather.sunrise ? weather.sunrise : weather.sunset).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: !hour24 })}</span>
            </p>
          )}
        </header>

        <section className="now-section" aria-label="Time left">
          <Progress label="Today" value={share(day0, day0 + DAY)} note={`${inWords(day0 + DAY - now)} left`} />
          <Progress label="This week" value={share(week0, week0 + 7 * DAY)} note={weekLeft ? `${plural(weekLeft, "day")} after today` : "Last day"} />
          <Progress label={date.toLocaleDateString(undefined, { month: "long" })} value={share(month0, month1)} note={monthLeft ? `${plural(monthLeft, "day")} after today` : "Last day"} />
          <Progress label={String(date.getFullYear())} value={share(year0, year1)} note={yearLeft ? `${plural(yearLeft, "day")} after today` : "Last day"} />
        </section>

        <section className="now-section now-pair" aria-label="Countdowns">
          <div>
            <span className="now-label">{weekend ? "The weekend ends in" : "The weekend starts in"}</span>
            <strong>{inWords((weekend ? monday : saturday) - now)}</strong>
          </div>
          <div>
            <span className="now-label">{date.getFullYear() + 1} starts in</span>
            <strong>{inWords(year1 - now)}</strong>
          </div>
        </section>

        {(moment.now || moment.next) && (
          <section className="now-section now-routine" aria-label="Your routine">
            <span className="now-label">Your routine</span>
            {moment.now
              ? <p><i style={{ background: moment.now.color }} /><strong>{moment.now.name}</strong> until {moment.now.until} · {minutesText(moment.now.left)} left</p>
              : <p>Nothing planned right now.</p>}
            {moment.next && <p className="now-routine-next"><i style={{ background: moment.next.color }} />Then {moment.next.name} at {moment.next.at}</p>}
          </section>
        )}

        <section className="now-section now-plans" aria-label="Next on your calendar">
          <span className="now-label">Next on your calendar</span>
          {next ? (
            <>
              <button type="button" className="now-next" onClick={() => onOpen(next.event, next.day)}>
                <strong>{next.event.title}</strong>
                <span>{whenDay(next.day)} · {formatRange(next.event, hour24)} · {next.at <= now ? (next.event.allDay ? "today" : "happening now") : `in ${inWords(next.at - now)}`}</span>
              </button>
              {later.length > 0 && (
                <ol className="now-later">
                  {later.map(u => (
                    <li key={u.event.id + u.day}>
                      <button type="button" onClick={() => onOpen(u.event, u.day)}>
                        <span>{u.event.title}</span>
                        <span>{whenDay(u.day)} · {formatRange(u.event, hour24)}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </>
          ) : <p className="now-empty">Nothing planned. Your calendar is clear.</p>}
        </section>
      </div>
    </div>
  );
}
