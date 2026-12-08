// The weather line in the date bar, and the weather part of the calendar settings.
import { useEffect, useState } from "react";
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudRain, CloudSnow, CloudSun, LocateFixed, Moon, Sun } from "lucide-react";
import type { WeatherPlace } from "./calendarModel";
import { describe, searchPlaces, type Weather, type WeatherKind } from "./weather";

export function WeatherIcon({ kind, day, size = 15 }: { kind: WeatherKind; day: boolean; size?: number }) {
  const Icon = { clear: day ? Sun : Moon, partly: day ? CloudSun : Cloud, cloudy: Cloud, fog: CloudFog, drizzle: CloudDrizzle,
    rain: CloudRain, snow: CloudSnow, storm: CloudLightning }[kind];
  return <Icon size={size} aria-hidden="true" />;
}

export const degrees = (n: number) => `${Math.round(n)}°`;

/** "12° Light rain" in the date bar; asks for a place when there is none. */
export function WeatherChip({ weather, hasPlace, error, onSetup }: { weather: Weather | null; hasPlace: boolean; error: string; onSetup: () => void }) {
  if (!hasPlace) return <button type="button" className="cal-weather-chip is-empty" onClick={onSetup}><CloudSun size={15} aria-hidden="true" />Add weather</button>;
  if (!weather) return <span className="cal-weather-chip is-quiet" title={error || "Loading the weather"}>{error ? "Weather unavailable" : "…"}</span>;
  return (
    <button type="button" className="cal-weather-chip" onClick={onSetup}
      title={`${describe(weather)} in ${weather.place}. High ${degrees(weather.high)}, low ${degrees(weather.low)}.`}>
      <WeatherIcon kind={weather.kind} day={weather.isDay} />
      <strong>{degrees(weather.temp)}</strong>
      <span>{describe(weather)}</span>
    </button>
  );
}

export function WeatherSettings({ place, fahrenheit, sky, onPlace, onUnit, onSky }: {
  place: WeatherPlace | null; fahrenheit: boolean; sky: boolean;
  onPlace: (place: WeatherPlace | null) => void; onUnit: (fahrenheit: boolean) => void; onSky: (on: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<WeatherPlace[]>([]);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (query.trim().length < 2) { setResults([]); return; }
    const ctrl = new AbortController();
    const t = window.setTimeout(() => {
      searchPlaces(query, ctrl.signal).then(r => { setResults(r); setNote(r.length ? "" : "No places found"); })
        .catch(err => { if (!ctrl.signal.aborted) setNote(String(err instanceof Error ? err.message : err)); });
    }, 280);
    return () => { ctrl.abort(); window.clearTimeout(t); };
  }, [query]);

  function locate() {
    if (!navigator.geolocation) { setNote("Location is not available here. Search for your city instead."); return; }
    setNote("Finding you…");
    navigator.geolocation.getCurrentPosition(
      pos => { onPlace({ name: "My location", lat: +pos.coords.latitude.toFixed(3), lon: +pos.coords.longitude.toFixed(3) }); setNote(""); },
      () => setNote("Could not get your location. Search for your city instead."),
      { timeout: 10_000, maximumAge: 3_600_000 },
    );
  }

  return (
    <div className="cal-weather-settings">
      <div className="cal-settings-row">
        <span>Place</span>
        <span className="cal-weather-place">{place ? place.name : "Not set"}
          {place && <button type="button" onClick={() => onPlace(null)}>Remove</button>}</span>
      </div>
      <div className="cal-weather-search">
        <input type="search" value={query} placeholder="Search for a city" aria-label="Search for a city"
          onChange={e => setQuery(e.target.value)} onKeyDown={e => e.stopPropagation()} />
        <button type="button" className="cal-icon" aria-label="Use my location" title="Use my location" onClick={locate}><LocateFixed size={14} /></button>
      </div>
      {results.length > 0 && (
        <ul className="cal-weather-results">
          {results.map(r => (
            <li key={`${r.lat},${r.lon}`}>
              <button type="button" onClick={() => { onPlace(r); setQuery(""); setResults([]); }}>
                {r.name}{r.country && <small>{r.country}</small>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {note && <p className="cal-weather-note">{note}</p>}
      <div className="cal-settings-row">
        <span>Units</span>
        <div className="cal-seg">
          <button type="button" aria-pressed={!fahrenheit} onClick={() => onUnit(false)}>°C</button>
          <button type="button" aria-pressed={fahrenheit} onClick={() => onUnit(true)}>°F</button>
        </div>
      </div>
      <label className="cal-settings-row">
        <span>Sky follows the weather</span>
        <input type="checkbox" className="cal-switch-input" checked={sky} onChange={e => onSky(e.target.checked)} />
      </label>
    </div>
  );
}
