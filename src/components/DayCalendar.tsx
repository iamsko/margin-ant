import { useEffect, useState } from "react";
import { ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { listDailyDates } from "../lib/api";
import { dateKeyOf, parseDateKey, todayKey } from "../lib/dailyDate";

interface DayCalendarProps {
  selectedDate: string | null;
  refreshKey: number;
  onSelectDate: (date: string) => void;
  onOpenOverview?: () => void;
}

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

export function DayCalendar({ selectedDate, refreshKey, onSelectDate, onOpenOverview }: DayCalendarProps) {
  const today = todayKey();
  const [month, setMonth] = useState(() => {
    const d = parseDateKey(selectedDate ?? today);
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const year = month.getFullYear();
  const monthIndex = month.getMonth();

  useEffect(() => {
    if (!selectedDate) return;
    const d = parseDateKey(selectedDate);
    setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
  }, [selectedDate]);

  useEffect(() => {
    let cancelled = false;
    listDailyDates(year, monthIndex + 1)
      .then((dates) => { if (!cancelled) setMarked(new Set(dates)); })
      .catch(() => { if (!cancelled) setMarked(new Set()); });
    return () => { cancelled = true; };
  }, [year, monthIndex, refreshKey]);

  const moveMonth = (delta: number) => setMonth(new Date(year, monthIndex + delta, 1));
  const count = new Date(year, monthIndex + 1, 0).getDate();
  const lead = (month.getDay() + 6) % 7;
  const goToday = () => {
    const d = parseDateKey(today);
    setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
    onSelectDate(today);
  };

  return (
    <section className={`day-cal${onOpenOverview ? " day-cal-mini" : " day-cal-overview"}`} aria-label="Daily notes calendar" data-testid="day-calendar">
      {onOpenOverview && (
        <button className="daily-launch" type="button" onClick={onOpenOverview} data-testid="day-cal-expand">
          <CalendarDays size={17} /><span>Daily overview</span><ArrowUpRight size={15} />
        </button>
      )}
      <div className="day-cal-head">
        <span className="day-cal-month" aria-live="polite">{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</span>
        <div className="day-cal-nav">
          <button type="button" className="day-cal-nav-btn" onClick={() => moveMonth(-1)} aria-label="Previous month"><ChevronLeft size={15} /></button>
          <button type="button" className="day-cal-today-btn" onClick={goToday} data-testid="day-cal-today">Today</button>
          <button type="button" className="day-cal-nav-btn" onClick={() => moveMonth(1)} aria-label="Next month"><ChevronRight size={15} /></button>
        </div>
      </div>
      <div className="day-cal-grid">
        {WEEKDAYS.map((day) => <span className="day-cal-weekday" key={day} aria-hidden="true">{day}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`empty-${i}`} aria-hidden="true" />)}
        {Array.from({ length: count }, (_, i) => {
          const key = dateKeyOf(year, monthIndex, i + 1);
          const isToday = key === today;
          const hasActivity = marked.has(key);
          const selected = key === selectedDate;
          return (
            <button type="button" key={key} data-testid={`day-${key}`}
              className={`day-cal-day${selected ? " is-open" : ""}${isToday ? " is-today" : ""}${hasActivity ? " is-done" : ""}`}
              onClick={() => onSelectDate(key)} aria-current={isToday ? "date" : undefined}
              aria-pressed={onOpenOverview ? undefined : selected}
              aria-label={`${parseDateKey(key).toLocaleDateString(undefined, { dateStyle: "full" })}${hasActivity ? ", has activity" : ""}`}>
              <span className="day-cal-num">{i + 1}</span>
              {hasActivity && <span className="daily-activity-dot" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </section>
  );
}
