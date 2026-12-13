// Calm background sound: the choices and the saved settings. No audio code here, so it can be tested on its own.

export type AmbientId = "rain" | "ocean" | "fire" | "wind" | "hum";

export interface AmbientSound { id: AmbientId; name: string; detail: string }

export const AMBIENT_SOUNDS: readonly AmbientSound[] = [
  { id: "rain", name: "Rain", detail: "Steady rain on a window" },
  { id: "ocean", name: "Ocean", detail: "Slow waves, far away" },
  { id: "fire", name: "Fireplace", detail: "Warm, with soft crackles" },
  { id: "wind", name: "Wind", detail: "Air moving through trees" },
  { id: "hum", name: "Soft hum", detail: "Deep, even, and quiet" },
];

export interface AmbientSettings { sound: AmbientId; volume: number }

export const DEFAULT_AMBIENT: AmbientSettings = { sound: "rain", volume: 0.35 };

export const clampVolume = (v: unknown): number => {
  const n = typeof v === "number" && Number.isFinite(v) ? v : DEFAULT_AMBIENT.volume;
  return Math.min(1, Math.max(0, Math.round(n * 100) / 100));
};

export const isAmbientId = (v: unknown): v is AmbientId => AMBIENT_SOUNDS.some(s => s.id === v);

export function parseAmbient(raw: string | null): AmbientSettings {
  if (!raw) return { ...DEFAULT_AMBIENT };
  try {
    const o = JSON.parse(raw) as Partial<AmbientSettings>;
    return { sound: isAmbientId(o.sound) ? o.sound : DEFAULT_AMBIENT.sound, volume: clampVolume(o.volume) };
  } catch { return { ...DEFAULT_AMBIENT }; }
}

/** The next sound in the list, wrapping round. */
export function nextAmbient(id: AmbientId, step = 1): AmbientId {
  const i = AMBIENT_SOUNDS.findIndex(s => s.id === id);
  return AMBIENT_SOUNDS[(i + step + AMBIENT_SOUNDS.length) % AMBIENT_SOUNDS.length].id;
}
