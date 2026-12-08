// Ready-made ways to write today's date and the time into a note.

export type DateChoice = { id: string; label: string; text: string };

function isoWeek(d: Date): { week: number; year: number } {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const start = Date.UTC(t.getUTCFullYear(), 0, 1);
  return { week: Math.ceil(((t.getTime() - start) / 86_400_000 + 1) / 7), year: t.getUTCFullYear() };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Every choice for the given moment, best-liked first. `locale` is only fixed in tests. */
export function dateChoices(now: Date, locale?: string): DateChoice[] {
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, o).format(now);
  const full = f({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const time = f({ hour: "numeric", minute: "2-digit" });
  const iso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const clock = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const { week, year } = isoWeek(now);
  return [
    { id: "full", label: "Full date", text: full },
    { id: "full-time", label: "Full date and time", text: `${full}, ${time}` },
    { id: "iso", label: "Year-month-day", text: iso },
    { id: "iso-time", label: "Year-month-day and time", text: `${iso} ${clock}` },
    { id: "short", label: "Short date", text: f({ day: "numeric", month: "short", year: "numeric" }) },
    { id: "day-month", label: "Day and month", text: f({ weekday: "short", day: "numeric", month: "short" }) },
    { id: "weekday", label: "Day of the week", text: f({ weekday: "long" }) },
    { id: "month-year", label: "Month and year", text: f({ month: "long", year: "numeric" }) },
    { id: "time", label: "Time", text: time },
    { id: "time-24", label: "Time, 24-hour", text: clock },
    { id: "week", label: "Week number", text: `Week ${week}, ${year}` },
  ];
}
