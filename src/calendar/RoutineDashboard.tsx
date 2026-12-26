import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Target,
} from "lucide-react";
import { addDays, fromKey, todayKey, toKey } from "./calendarModel";
import { DAY_MIN, timeLabel, type Routine } from "./routineModel";
import {
  routineReport,
  setBlockDone,
  shiftPeriod,
  type Breakdown,
  type Measure,
  type Period,
  type Report,
} from "./routineAnalytics";
import "./routine-dashboard.css";

type Day = Report["days"][number];
type Props = { routine: Routine; onChange: (next: Routine) => void; onClose: () => void; hour24?: boolean };
const fmt = (date: string, options: Intl.DateTimeFormatOptions) =>
  fromKey(date).toLocaleDateString("en-US", options);
const shortDay = (date: string) => fmt(date, { weekday: "short", month: "short", day: "numeric" });
const duration = (minutes: number) => {
  const h = Math.floor(minutes / 60),
    m = Math.round(minutes % 60);
  return h ? h + "h" + (m ? " " + m + "m" : "") : m + "m";
};
const share = (part: number, total: number) => {
  const percent = total ? (part * 100) / total : 0;
  return percent > 0 && percent < 0.1 ? "<0.1%" : Math.round(percent * 10) / 10 + "%";
};
const tint = (c: string) => `color-mix(in oklab, ${c} 73%, var(--accent))`;
const sum = (n: number, label: string) => n + " " + label + (n === 1 ? "" : "s");

function rangeLabel(period: Period, days: Day[]) {
  const first = days[0].date,
    last = days[days.length - 1].date;
  if (period === "day") return shortDay(first) + ", " + first.slice(0, 4);
  if (period === "month") return fmt(first, { month: "long", year: "numeric" });
  const month = first.slice(0, 7) !== last.slice(0, 7);
  return (
    fmt(first, {
      day: "numeric",
      month: "short",
      year: first.slice(0, 4) === last.slice(0, 4) ? undefined : "numeric",
    }) +
    " – " +
    fmt(last, { day: "numeric", month: month ? "short" : undefined }) +
    ", " +
    last.slice(0, 4)
  );
}

function Coverage({
  report,
  measure,
  select,
}: {
  report: Report;
  measure: Measure;
  select: (measure: Measure) => void;
}) {
  const total = report[measure];
  let offset = 0;
  const segments = report.categories
    .filter((c) => c[measure])
    .map((c) => {
      const start = offset;
      offset += (c[measure] * 100) / report.available;
      return `${tint(c.color)} ${start}% ${offset}%`;
    });
  segments.push(`var(--bg-sunken) ${offset}% 100%`);
  return (
    <div className="rd-coverage">
      <div className="rd-ring" style={{ background: `conic-gradient(${segments.join(",")})` }}>
        <div>
          <strong>{duration(total)}</strong>
          <span>
            {share(total, report.available)} of {duration(report.available)}
          </span>
        </div>
      </div>
      <div className="rd-summary">
        <div role="group" className="rd-measures" aria-label="Show time by">
          {(["planned", "checked"] as const).map((m) => (
            <button
              key={m}
              aria-label={m === "planned" ? "Planned time" : "Checked-off time"}
              aria-pressed={measure === m}
              onClick={() => select(m)}
            >
              <span>{m === "planned" ? "Planned" : "Checked off"}</span>
              <b>{duration(report[m])}</b>
            </button>
          ))}
        </div>
        <div className="rd-free" title={share(report.unallocated, report.available) + " of this period"}>
          <span>Unallocated</span>
          <b>{duration(report.unallocated)}</b>
        </div>
      </div>
    </div>
  );
}

function TimeChart({
  report,
  selected,
  measure,
  select,
  hour24,
}: {
  report: Report;
  selected: Day;
  measure: Measure;
  select: (day: string) => void;
  hour24: boolean;
}) {
  const color = new Map(report.categories.map((c) => [c.id, c.color]));
  const { days } = report;
  const scale = Math.max(240, Math.ceil(Math.max(...days.map((d) => d[measure])) / 240) * 240);
  const monthly = days.length > 7;
  const what = measure === "planned" ? "Planned" : "Checked off";
  return (
    <div className="rd-chart">
      <div className="rd-chart-title">
        <h3>{days.length === 1 ? "Across the day" : what + " by day"}</h3>
        <span>
          {shortDay(selected.date)} · <b>{duration(selected[measure])}</b>
        </span>
      </div>
      {days.length === 1 ? (
        <div className="rd-timeline">
          {[0, 720].map((start) => (
            <div key={start}>
              <div className="rd-ticks">
                {[0, 180, 360, 540, 720].map((t) => (
                  <span key={t}>{timeLabel(start + t, hour24)}</span>
                ))}
              </div>
              <div className="rd-track">
                {selected.slices[measure].map((s) => {
                  const left = Math.max(s.start, start),
                    right = Math.min(s.end, start + 720);
                  if (right <= left) return null;
                  return (
                    <i
                      key={s.start}
                      title={(s.block.label || "Block") + " · " + duration(right - left)}
                      style={{
                        left: ((left - start) * 100) / 720 + "%",
                        width: ((right - left) * 100) / 720 + "%",
                        background: tint(color.get(s.block.category)!),
                      }}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rd-bars" data-month={monthly || undefined}>
          <div className="rd-scale">
            {[scale, scale / 2, 0].map((m) => (
              <span key={m}>{duration(m)}</span>
            ))}
          </div>
          {days.map((d, i) => {
            const active = selected.date === d.date;
            const label = shortDay(d.date) + " · " + duration(d[measure]) + " " + what.toLowerCase();
            return (
              <button
                key={d.date}
                aria-label={label}
                title={label}
                aria-pressed={active}
                onClick={() => select(d.date)}
                tabIndex={active ? 0 : -1}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
                  e.preventDefault();
                  const target =
                    e.key === "ArrowRight"
                      ? e.currentTarget.nextElementSibling
                      : e.currentTarget.previousElementSibling;
                  if (target instanceof HTMLButtonElement) {
                    target.focus();
                    target.click();
                  }
                }}
              >
                <span className="rd-stack">
                  {d.slices[measure].map((s) => (
                    <i
                      key={s.start}
                      title={label + "\n" + (s.block.label || "Block") + " · " + duration(s.end - s.start)}
                      style={{
                        height: ((s.end - s.start) * 100) / scale + "%",
                        background: tint(color.get(s.block.category)!),
                      }}
                    />
                  ))}
                </span>
                <span className="rd-day-num">
                  {monthly ? (i === 0 || (i + 1) % 5 === 0 ? i + 1 : "") : fmt(d.date, { weekday: "short" })}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function BreakdownTable({ report, measure }: { report: Report; measure: Measure }) {
  const [activities, showActivities] = useState(false);
  const [all, showAll] = useState(false);
  const rows = (activities ? report.activities : report.categories)
    .filter((c) => c.planned || c.checked)
    .sort((a, b) => b[measure] - a[measure] || b.planned - a.planned);
  const name = measure === "planned" ? "Planned" : "Checked";
  const days = (r: Breakdown) => (measure === "planned" ? r.days : r.checkedDays);
  return (
    <section className="rd-breakdown">
      <div className="rd-head">
        <h3>Where the time goes</h3>
        <div className="rd-segment" role="group" aria-label="Group time by">
          <button aria-pressed={!activities} onClick={() => showActivities(false)}>
            Categories
          </button>
          <button aria-pressed={activities} onClick={() => showActivities(true)}>
            Activities
          </button>
        </div>
      </div>
      <table aria-label={activities ? "Time by activity" : "Time by category"}>
        <thead>
          <tr>
            <th>{activities ? "Activity" : "Category"}</th>
            <th className="rd-frequency">Days</th>
            <th>Planned</th>
            <th>Checked</th>
            <th title={name + " time as a fraction of the whole period"}>Share</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, all ? undefined : 8).map((row) => (
            <tr key={row.id}>
              <th scope="row">
                <span className="rd-name">
                  <i style={{ background: tint(row.color) }} />
                  {row.name || "Untitled"}
                </span>
                <span className="rd-rule">
                  <i
                    style={{
                      background: tint(row.color),
                      width: (row[measure] * 100) / report.available + "%",
                    }}
                  />
                </span>
              </th>
              <td className="rd-frequency">{days(row)}</td>
              <td data-highlight={measure === "planned"}>{duration(row.planned)}</td>
              <td data-highlight={measure === "checked"}>{duration(row.checked)}</td>
              <td title={share(row[measure], report[measure]) + " of " + name.toLowerCase() + " time"}>
                {share(row[measure], report.available)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > 8 && (
        <button className="rd-link" onClick={() => showAll(!all)}>
          {all ? "Show fewer" : "Show all " + rows.length}
        </button>
      )}
      <p className="rd-note">
        Share shows {name.toLowerCase()} time as a percentage of all {duration(report.available)} in this
        period.
      </p>
    </section>
  );
}

function DailyLog({
  day,
  hour24,
  today,
  move,
  routine,
  onChange,
}: {
  day: Day;
  today: string;
  hour24: boolean;
  move: (by: number) => void;
} & Pick<Props, "routine" | "onChange">) {
  const future = day.date > today;
  const categories = new Map(routine.categories.map((c) => [c.id, c]));
  return (
    <section className="rd-log">
      <div className="rd-head">
        <h3>{day.date === today ? "Today" : shortDay(day.date)}</h3>
        <div className="rd-nav">
          <button aria-label="Previous log day" onClick={() => move(-1)}>
            <ChevronLeft />
          </button>
          <button aria-label="Next log day" onClick={() => move(1)}>
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className="rd-log-caption">
        {future
          ? "Check off blocks on the day or later."
          : day.entries.filter((e) => e.done).length + " of " + day.entries.length + " blocks checked off"}
        <b>{duration(day.checked)}</b>
      </div>
      {!day.entries.length && <p className="rd-note">No blocks scheduled for this day.</p>}
      <div className="rd-checklist">
        {day.entries.map((e) => {
          const c = categories.get(e.block.category);
          const name = e.block.label || c?.name || "Untitled";
          const overnight = e.block.start < DAY_MIN && e.block.end > DAY_MIN;
          const spill = overnight ? (e.day === day.date ? " · Continues tomorrow" : " · From yesterday") : "";
          return (
            <label key={e.day + e.block.id} data-done={e.done} aria-disabled={future}>
              <input
                type="checkbox"
                disabled={future}
                checked={e.done}
                aria-label={name + " at " + timeLabel(e.start, hour24)}
                onChange={(event) =>
                  onChange(setBlockDone(routine, e.day, e.block, event.target.checked, today))
                }
              />
              <span className="rd-check">
                <Check size={13} strokeWidth={3} />
              </span>
              <span className="rd-item">
                <strong>{name}</strong>
                <small>
                  {timeLabel(e.start, hour24)} – {timeLabel(e.end, hour24)}
                  {spill}
                </small>
              </span>
              <span>{duration(e.end - e.start)}</span>
            </label>
          );
        })}
      </div>
      {day.entries.some((e) => e.block.start < DAY_MIN && e.block.end > DAY_MIN) && (
        <p className="rd-note">
          Checking an overnight block includes both days. Each day shows its own portion.
        </p>
      )}
    </section>
  );
}

function Goals({ routine, onChange, week }: Pick<Props, "routine" | "onChange"> & { week: Report }) {
  return (
    <details className="rd-goals">
      <summary>
        <Target size={17} /> Weekly goals <span>{rangeLabel("week", week.days)}</span>
        <ChevronDown size={15} />
      </summary>
      <p className="rd-note">Set a target in hours for each category. Clear the field to remove a goal.</p>
      {routine.categories.map((c) => {
        const row = week.categories.find((item) => item.id === c.id)!;
        const goal = routine.targets[c.id] || 0;
        const hours = goal ? Math.round((goal * 100) / 60) / 100 : "";
        return (
          <label key={c.id}>
            <span className="rd-name">
              <i style={{ background: tint(c.color) }} />
              {c.name}
            </span>
            <small>
              {duration(row.planned)} planned · {duration(row.checked)} checked
            </small>
            <span className="rd-input">
              <input
                type="number"
                min={0}
                max={168}
                step="any"
                inputMode="decimal"
                placeholder="—"
                key={String(goal)}
                defaultValue={hours}
                aria-label={"Weekly goal for " + c.name + ", in hours"}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
                onBlur={(e) => {
                  const input = e.currentTarget;
                  if (!input.validity.valid) {
                    input.value = String(hours);
                    return;
                  }
                  const minutes = Math.round(Number(input.value) * 60);
                  if (minutes === goal) {
                    input.value = String(hours);
                    return;
                  }
                  const targets = { ...routine.targets };
                  if (minutes > 0) targets[c.id] = minutes;
                  else delete targets[c.id];
                  onChange({ ...routine, targets });
                }}
              />{" "}
              h
            </span>
            {goal > 0 && (
              <span className="rd-status">
                {row.checked >= goal
                  ? "Goal reached"
                  : row.planned >= goal
                    ? share(row.checked, goal) + " checked"
                    : duration(goal - row.planned) + " short"}
              </span>
            )}
          </label>
        );
      })}
    </details>
  );
}

function Habits({ report, measure, hour24 }: { report: Report; measure: Measure; hour24: boolean }) {
  const max = Math.max(1, ...report.periods.map((p) => p[measure]));
  return (
    <section className="rd-habits">
      <h3>Daily habits</h3>
      <div className="rd-history">
        <span>
          <b>{report.due ? share(report.completed, report.due) : "—"}</b>
          {report.completed} of {report.due} blocks checked
        </span>
        <span>
          <b>{sum(report.checkedDays, "day")}</b>With check-ins
        </span>
        <span>
          <b>{sum(report.longest, "day")}</b>Best streak
        </span>
      </div>
      <h4>
        <Clock3 size={14} />
        {measure === "planned" ? "Planned" : "Checked off"} by time of day
      </h4>
      {report.periods.map((p, i) => (
        <div className="rd-time" key={p.name}>
          <span>{hour24 ? timeLabel(i * 360, true) + " – " + timeLabel((i + 1) * 360, true) : p.name}</span>
          <span className="rd-rule">
            <i style={{ width: (p[measure] * 100) / max + "%" }} />
          </span>
          <b>{duration(p[measure])}</b>
        </div>
      ))}
      <p className="rd-note">
        Completion counts blocks through today. A streak counts consecutive days with at least one check-in in
        the selected period.
      </p>
    </section>
  );
}

export function RoutineDashboard({ routine, onChange, onClose, hour24 = false }: Props) {
  const [today, setToday] = useState(() => todayKey());
  const [date, setDate] = useState(today);
  const [period, setPeriod] = useState<Period>("week");
  const [measure, setMeasure] = useState<Measure>("planned");
  useEffect(() => {
    const timer = window.setInterval(() => setToday(todayKey()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const report = useMemo(() => routineReport(routine, date, period, today), [routine, date, period, today]);
  const week = useMemo(
    () => (period === "week" ? report : routineReport(routine, date, "week", today)),
    [report, routine, date, period, today],
  );
  const selected = report.days.find((day) => day.date === date)!;
  return (
    <section
      className="routine-dashboard"
      aria-label="Routine dashboard"
      data-testid="routine-dashboard"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="rd-toolbar">
        <button
          className="rd-back"
          onClick={onClose}
          autoFocus
          title="Back to routine"
          aria-label="Back to routine"
        >
          <ArrowLeft />
        </button>
        <h2>Dashboard</h2>
        <span className="rd-routine-name" title={routine.title}>
          {routine.title}
        </span>
        <div className="rd-segment" role="group" aria-label="Dashboard period">
          {(["day", "week", "month"] as const).map((p) => (
            <button key={p} aria-pressed={period === p} onClick={() => setPeriod(p)}>
              {p[0].toUpperCase() + p.slice(1)}
            </button>
          ))}
        </div>
        <div className="rd-nav">
          <button aria-label={"Previous " + period} onClick={() => setDate(shiftPeriod(date, period, -1))}>
            <ChevronLeft />
          </button>
          <label className="rd-date">
            <CalendarDays size={14} /> {rangeLabel(period, report.days)}
            <input
              aria-label="Go to date"
              type="date"
              value={date}
              min="1000-01-01"
              max="9998-12-31"
              onChange={(e) => {
                const key = e.target.value;
                if (key && e.target.validity.valid && toKey(fromKey(key)) === key) setDate(key);
              }}
            />
          </label>
          <button aria-label={"Next " + period} onClick={() => setDate(shiftPeriod(date, period, 1))}>
            <ChevronRight />
          </button>
          <button className="rd-today" onClick={() => setDate(today)}>
            Today
          </button>
        </div>
      </header>
      <div className="rd-scroll scroller">
        <div className="rd-content">
          <section className="rd-overview" aria-label="Time allocation">
            <Coverage report={report} measure={measure} select={setMeasure} />
            <TimeChart
              report={report}
              selected={selected}
              measure={measure}
              select={setDate}
              hour24={hour24}
            />
          </section>
          <p className="rd-note rd-caption">
            Planned time follows your current routine. Checked-off hours use the scheduled length of completed
            blocks.
            {report.overlap > 0 &&
              " " + duration(report.overlap) + " overlaps. The top block gets that time once."}
          </p>
          {!report.activities.length && (
            <div className="rd-empty">
              <h3>{routine.blocks.length ? "No blocks in this period" : "Your routine is empty"}</h3>
              <button className="rd-link" onClick={onClose}>
                Back to routine to plan a block
              </button>
            </div>
          )}
          <div className="rd-columns">
            <div>
              {!!report.activities.length && <BreakdownTable report={report} measure={measure} />}
              <Goals routine={routine} week={week} onChange={onChange} />
              <Habits report={report} measure={measure} hour24={hour24} />
            </div>
            <DailyLog
              day={selected}
              today={today}
              hour24={hour24}
              move={(by) => setDate(addDays(date, by))}
              routine={routine}
              onChange={onChange}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
