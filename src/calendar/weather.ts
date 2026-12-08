// Current weather for the Calendar room's sky. Uses Open-Meteo (free, no account).
// Only the place the person chose is sent; results are cached for a while.

export type WeatherKind = "clear" | "partly" | "cloudy" | "fog" | "drizzle" | "rain" | "snow" | "storm";
export type TimeOfDay = "dawn" | "day" | "dusk" | "night";
export type Place = { name: string; country?: string; lat: number; lon: number };
export type Weather = {
  kind: WeatherKind; code: number; temp: number; high: number; low: number; wind: number;
  isDay: boolean; sunrise: number; sunset: number; fetchedAt: number; place: string;
};

/** WMO weather codes, grouped into the skies we draw. */
export function weatherKind(code: number): WeatherKind {
  if (code <= 1) return "clear";
  if (code === 2) return "partly";
  if (code === 3) return "cloudy";
  if (code === 45 || code === 48) return "fog";
  if (code >= 51 && code <= 57) return "drizzle";
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return "rain";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 95) return "storm";
  return "cloudy";
}

const DESCRIPTIONS: Record<WeatherKind, string> = {
  clear: "Clear", partly: "Partly cloudy", cloudy: "Cloudy", fog: "Foggy",
  drizzle: "Drizzle", rain: "Rain", snow: "Snow", storm: "Thunderstorm",
};
export function describe(w: Pick<Weather, "kind" | "code" | "isDay">): string {
  if (w.kind === "clear") return w.isDay ? "Sunny" : "Clear";
  if (w.code === 65 || w.code === 82) return "Heavy rain";
  if (w.code === 61 || w.code === 80) return "Light rain";
  if (w.code === 75 || w.code === 86) return "Heavy snow";
  return DESCRIPTIONS[w.kind];
}

/** Dawn and dusk are the hour around sunrise and sunset. */
export function timeOfDay(now: number, sunrise: number, sunset: number): TimeOfDay {
  const H = 3_600_000;
  if (Math.abs(now - sunrise) < 0.75 * H) return "dawn";
  if (Math.abs(now - sunset) < 0.75 * H) return "dusk";
  return now > sunrise && now < sunset ? "day" : "night";
}

/** A rough sun clock for when there is no weather yet: 7am to 5pm. */
export function fallbackSun(now = new Date()): { sunrise: number; sunset: number } {
  const d = new Date(now); d.setHours(7, 0, 0, 0);
  const e = new Date(now); e.setHours(17, 0, 0, 0);
  return { sunrise: d.getTime(), sunset: e.getTime() };
}

const CACHE = "marginant.weather.cache";
const FRESH_MS = 20 * 60_000;

export async function searchPlaces(query: string, signal?: AbortSignal): Promise<Place[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&format=json&name=${encodeURIComponent(q)}`, { signal });
  if (!res.ok) throw Error(`Place search failed (${res.status})`);
  const data = await res.json() as { results?: { name: string; country?: string; admin1?: string; latitude: number; longitude: number }[] };
  return (data.results ?? []).map(r => ({ name: r.admin1 && r.admin1 !== r.name ? `${r.name}, ${r.admin1}` : r.name, country: r.country, lat: r.latitude, lon: r.longitude }));
}

type Raw = {
  current: { temperature_2m: number; weather_code: number; is_day: number; wind_speed_10m: number };
  daily: { temperature_2m_max: number[]; temperature_2m_min: number[]; sunrise: string[]; sunset: string[] };
  utc_offset_seconds: number;
};

/** Open-Meteo gives local times without a zone; turn them into real moments using the place's offset. */
function localToEpoch(text: string, offsetSeconds: number): number {
  return Date.parse(`${text}:00Z`) - offsetSeconds * 1000;
}

export function readWeather(raw: Raw, place: string, now = Date.now()): Weather {
  const c = raw.current;
  return {
    kind: weatherKind(c.weather_code), code: c.weather_code, temp: c.temperature_2m, wind: c.wind_speed_10m, isDay: c.is_day === 1,
    high: raw.daily.temperature_2m_max[0], low: raw.daily.temperature_2m_min[0],
    sunrise: localToEpoch(raw.daily.sunrise[0], raw.utc_offset_seconds), sunset: localToEpoch(raw.daily.sunset[0], raw.utc_offset_seconds),
    fetchedAt: now, place,
  };
}

export async function fetchWeather(place: Place, fahrenheit: boolean): Promise<Weather> {
  const key = `${place.lat.toFixed(2)},${place.lon.toFixed(2)},${fahrenheit ? "f" : "c"}`;
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE) ?? "null") as { key: string; weather: Weather } | null;
    if (cached?.key === key && Date.now() - cached.weather.fetchedAt < FRESH_MS) return cached.weather;
  } catch { /* fetch again */ }
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}`
    + "&current=temperature_2m,weather_code,is_day,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,sunrise,sunset"
    + `&timezone=auto&forecast_days=1${fahrenheit ? "&temperature_unit=fahrenheit&wind_speed_unit=mph" : ""}`;
  const res = await fetch(url);
  if (!res.ok) throw Error(`Weather is unavailable (${res.status})`);
  const weather = readWeather(await res.json() as Raw, place.name);
  try { localStorage.setItem(CACHE, JSON.stringify({ key, weather })); } catch { /* memory only */ }
  return weather;
}
