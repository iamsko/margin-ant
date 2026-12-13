// A quiet sound player in the sidebar footer: rain, ocean, fire, wind or a soft hum, to keep you company while you write.
import { useEffect, useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { AMBIENT_SOUNDS, clampVolume, parseAmbient, type AmbientId, type AmbientSettings } from "../lib/ambienceModel";
import { playAmbient, setAmbientVolume, stopAmbient } from "../lib/ambience";
import { readStore, writeStore } from "../lib/store";
import "../styles/ambience.css";

const STORE = "ambience";
/** Any part of the app can play or stop the sound with this window event. */
export const AMBIENCE_TOGGLE = "marginant:ambience-toggle";

export function Ambience() {
  const [cfg, setCfg] = useState<AmbientSettings | null>(null);
  const [on, setOn] = useState(false);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => { let live = true; void readStore(STORE).then(r => { if (live) setCfg(parseAmbient(r)); }); return () => { live = false; stopAmbient(); }; }, []);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("pointerdown", away); window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", away); window.removeEventListener("keydown", esc); };
  }, [open]);

  // The command palette's "Calm sound: play/stop" does what the main button does.
  useEffect(() => {
    if (!cfg) return;
    const toggle = () => {
      if (on) { stopAmbient(); setOn(false); return; }
      setOn(true); void playAmbient(cfg.sound, cfg.volume).catch(() => setOn(false));
    };
    window.addEventListener(AMBIENCE_TOGGLE, toggle);
    return () => window.removeEventListener(AMBIENCE_TOGGLE, toggle);
  }, [cfg, on]);

  if (!cfg) return null;
  const save = (next: AmbientSettings) => { setCfg(next); void writeStore(STORE, JSON.stringify(next)); };
  const start = (sound: AmbientId, volume: number) => { setOn(true); void playAmbient(sound, volume).catch(() => setOn(false)); };
  const current = AMBIENT_SOUNDS.find(s => s.id === cfg.sound) ?? AMBIENT_SOUNDS[0];

  return (
    <div className="ambience" ref={root}>
      {open ? (
        <div className="ambience-pop" role="dialog" aria-label="Calm sounds">
          <div className="ambience-list" role="radiogroup" aria-label="Sound">
            {AMBIENT_SOUNDS.map(s => (
              <button key={s.id} type="button" role="radio" aria-checked={s.id === cfg.sound} className={`ambience-item${s.id === cfg.sound ? " is-on" : ""}`}
                onClick={() => { save({ ...cfg, sound: s.id }); start(s.id, cfg.volume); }}>
                <span className="ambience-name">{s.name}</span>
                <span className="ambience-detail">{s.detail}</span>
              </button>
            ))}
          </div>
          <label className="ambience-vol">
            <VolumeX size={13} aria-hidden="true" />
            <input type="range" min={0} max={100} value={Math.round(cfg.volume * 100)} aria-label="Volume"
              onChange={e => { const v = clampVolume(Number(e.target.value) / 100); save({ ...cfg, volume: v }); setAmbientVolume(v); }} />
            <Volume2 size={13} aria-hidden="true" />
          </label>
        </div>
      ) : null}
      <div className="ambience-bar">
        <button type="button" className={`ambience-main${on ? " is-playing" : ""}`} aria-pressed={on} data-testid="ambience-toggle"
          title={on ? "Stop the sound" : `Play ${current.name.toLowerCase()}`}
          onClick={() => { if (on) { stopAmbient(); setOn(false); } else start(cfg.sound, cfg.volume); }}>
          {on ? <Volume2 size={15} /> : <VolumeX size={15} />}
          <span>{on ? current.name : "Calm sound"}</span>
          {on ? <i className="ambience-wave" aria-hidden="true"><b /><b /><b /></i> : null}
        </button>
        <button type="button" className="ambience-more" aria-expanded={open} aria-label="Choose a sound" title="Choose a sound" onClick={() => setOpen(o => !o)}>
          <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 7.5 6 4l3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      </div>
    </div>
  );
}
