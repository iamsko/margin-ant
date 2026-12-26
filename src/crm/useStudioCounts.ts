import { invoke, isTauri } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";

// Aggregate page loads, not unique visitors. The .tech form is separate.
type Report = Record<string, [number, number, number, number, number, number]>;
export interface StudioDay {
  day: string;
  reported: boolean;
  views: number;
  home: number;
  work: number;
  about: number;
  quote: number;
  starts: number;
  saved: number;
}

const toronto = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit",
});

export function studioWeek(rows: Report, now: number): StudioDay[] {
  // Do calendar arithmetic on day labels to avoid DST skips and duplicates.
  const end = Date.parse(toronto.format(now) + "T00:00:00Z");
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(end - (6 - index) * 86_400_000).toISOString().slice(0, 10);
    const [home, work, about, quote, starts, saved] = rows[day] ?? [0, 0, 0, 0, 0, 0];
    return { day, reported: !!rows[day], home, work, about, quote, starts, saved, views: home + work + about + quote };
  });
}

let pending: Promise<Report> | undefined;
function readReport() {
  // Share an in-flight report across room changes and React remounts.
  return pending ??= invoke<Report>("studio_counts").finally(() => { pending = undefined; });
}

const period = 60_000;
export function useStudioCounts(enabled = true) {
  const [data, setData] = useState<{ week: StudioDay[]; lastSync: number | null }>({
    week: [], lastSync: null,
  });
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const refreshRef = useRef<() => void>(() => {});
  const refresh = useCallback(() => refreshRef.current(), []);
  useEffect(() => {
    if (!enabled || !isTauri()) {
      setLoading(false);
      setError(enabled ? "Open the desktop app for website reports." : null);
      return;
    }
    let active = true;
    let busy = false;
    let previous = 0;
    const load = async () => {
      if (!active || busy || document.hidden) return;
      busy = true;
      previous = Date.now();
      setLoading(true);
      try {
        const result = await readReport();
        if (!active) return;
        const lastSync = Date.now();
        setData({ week: studioWeek(result, lastSync), lastSync });
        setError(null);
      } catch {
        if (active) setError("Website report unavailable");
      } finally {
        busy = false;
        if (active) setLoading(false);
      }
    };
    const resume = () => { if (Date.now() - previous >= period) void load(); };
    refreshRef.current = load;
    void load();
    const timer = window.setInterval(load, period);
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", load);
    return () => {
      active = false;
      refreshRef.current = () => {};
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", load);
    };
  }, [enabled]);

  // Never display yesterday's tally as today's after an offline midnight.
  const week = data.week[6]?.day === toronto.format(Date.now()) ? data.week : [];
  return { today: week[6] ?? null, week, lastSync: data.lastSync, loading, error, refresh };
}
