// Keeps the current weather and the time of day up to date for the Calendar room.
import { useEffect, useState } from "react";
import type { WeatherPlace } from "./calendarModel";
import { fallbackSun, fetchWeather, timeOfDay, type TimeOfDay, type Weather, type WeatherKind } from "./weather";

const REFRESH_MS = 20 * 60_000;
const KINDS: WeatherKind[] = ["clear", "partly", "cloudy", "fog", "drizzle", "rain", "snow", "storm"];
const TIMES: TimeOfDay[] = ["dawn", "day", "dusk", "night"];

/** While developing, `?sky=rain-night` shows any sky without waiting for the weather. */
function devSky(): { kind?: WeatherKind; time?: TimeOfDay } {
  if (!(import.meta as { env?: { DEV?: boolean } }).env?.DEV) return {};
  const [k, t] = (new URLSearchParams(location.search).get("sky") ?? "").split("-");
  return { kind: KINDS.find(x => x === k), time: TIMES.find(x => x === t) };
}

export function useWeather(place: WeatherPlace | null, fahrenheit: boolean) {
  const [weather, setWeather] = useState<Weather | null>(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(t); }, []);
  useEffect(() => {
    if (!place) { setWeather(null); return; }
    let live = true;
    const load = () => fetchWeather(place, fahrenheit)
      .then(w => { if (live) { setWeather(w); setError(""); } })
      .catch(err => { if (live) setError(String(err instanceof Error ? err.message : err)); });
    void load();
    const t = window.setInterval(load, REFRESH_MS);
    return () => { live = false; window.clearInterval(t); };
  }, [place?.lat, place?.lon, place?.name, fahrenheit]); // eslint-disable-line react-hooks/exhaustive-deps

  const sun = weather ?? fallbackSun(new Date(now));
  const dev = devSky();
  return {
    weather, error,
    kind: dev.kind ?? weather?.kind ?? "clear" as WeatherKind,
    time: dev.time ?? timeOfDay(now, sun.sunrise, sun.sunset),
  };
}
