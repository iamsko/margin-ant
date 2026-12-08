// Weather codes become the right sky, and sun times are read in the place's own time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { describe, readWeather, timeOfDay, weatherKind } from "../src/calendar/weather.ts";

test("weather codes map to the skies we draw", () => {
  assert.deepEqual([0, 2, 3, 45, 53, 63, 81, 73, 95].map(weatherKind),
    ["clear", "partly", "cloudy", "fog", "drizzle", "rain", "rain", "snow", "storm"]);
  assert.equal(describe({ kind: "clear", code: 0, isDay: false }), "Clear");
  assert.equal(describe({ kind: "clear", code: 0, isDay: true }), "Sunny");
  assert.equal(describe({ kind: "rain", code: 61, isDay: true }), "Light rain");
});

test("dawn and dusk are the hour around sunrise and sunset", () => {
  const H = 3_600_000, rise = 7 * H, set = 17 * H;
  assert.deepEqual([6.5, 12, 17.3, 22].map(h => timeOfDay(h * H, rise, set)), ["dawn", "day", "dusk", "night"]);
});

test("sunrise is read in the place's time zone", () => {
  const w = readWeather({
    current: { temperature_2m: 12.4, weather_code: 61, is_day: 1, wind_speed_10m: 9 },
    daily: { temperature_2m_max: [15], temperature_2m_min: [9], sunrise: ["2026-11-30T07:30"], sunset: ["2026-11-30T17:10"] },
    utc_offset_seconds: 3600,
  }, "Lisbon", 0);
  assert.equal(new Date(w.sunrise).toISOString(), "2026-11-30T06:30:00.000Z");
  assert.equal(w.kind, "rain");
  assert.equal(w.place, "Lisbon");
});
