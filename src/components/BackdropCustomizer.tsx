// The controls for "Your picture": a small panel that floats over every room, so a change can be judged where it matters.
// It can be dragged by its top. The panel itself is always solid; only the app behind it changes.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Bookmark, Eye, FlipHorizontal2, Move, Redo2, Undo2, Wand2, X } from "lucide-react";
import { currentBackdrop, enlargement, FADES, isSaved, MAX_ZOOM, NEW_LOOK, pan, PRESETS, RANGE, type Backdrop, type Look } from "../lib/backdrop";
import { applyPreset, canRedo, canUndo, findPalette, makeItNice, redoLook, resetLook, saveLook, setBench, setLook, setPlaying, setRest, undoLook, useBackdrops, useBench } from "../lib/backdropStore";
import { BarSlider } from "./BarSlider";
import "../styles/backdrop-customizer.css";

const PLACE_KEY = "marginant.backdrop-panel";
const TABS = ["Picture", "Light", "Colour", "Glass", "Motion"] as const;
type Tab = (typeof TABS)[number];
type NumberKey = keyof typeof RANGE;

const percent = (v: number) => `${v}%`;
const plus = (v: number) => (v > 0 ? `+${v}` : String(v));
const off = (v: number) => (v ? String(v) : "Off");

export default function BackdropCustomizer() {
  const shelf = useBackdrops();
  const bench = useBench();
  const item = currentBackdrop(shelf);
  const [tab, setTab] = useState<Tab>("Picture");
  const panel = useRef<HTMLElement>(null);
  const [at, setAt] = usePanelPlace(panel);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (bench.placing || !(event.ctrlKey || event.metaKey) || !panel.current?.contains(document.activeElement) || document.activeElement?.matches("input")) return;
      const letter = event.key.toLowerCase();
      if (letter !== "z" && letter !== "y") return;
      event.preventDefault();
      event.stopPropagation();
      if (letter === "y" || event.shiftKey) redoLook(); else undoLook();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [bench.placing]);

  useEffect(() => { void findPalette().catch(() => undefined); }, [item?.id]);

  if (!item) return null;
  if (bench.placing) return createPortal(<MovePicture item={item} />, document.body);
  const { look } = item;
  const saved = isSaved(shelf);
  const slider = (key: NumberKey, name: string, shown?: (v: number) => string, step?: number) => (
    <BarSlider key={key} name={name} value={look[key]} min={RANGE[key][0]} max={key === "blur" ? 60 : RANGE[key][1]} step={step} normal={NEW_LOOK[key]} shown={shown}
      onChange={(value) => setLook({ [key]: value })} testId={`backdrop-${key}`} />
  );

  return createPortal(
    <aside className="bdc" ref={panel} aria-label="Customize your picture" style={at ? { left: at.x, top: at.y } : undefined} data-hidden={bench.compare || undefined}
      onKeyDown={(event) => { if (event.key === "Escape") setBench({ open: false }); }}>
      <header onPointerDown={(event) => dragPanel(event, panel.current!, setAt)}>
        <strong>Your picture</strong>
        <button type="button" disabled={!canUndo()} onClick={undoLook} aria-label="Undo" title="Undo (Ctrl+Z)" data-testid="backdrop-undo"><Undo2 size={16} /></button>
        <button type="button" disabled={!canRedo()} onClick={redoLook} aria-label="Redo" title="Redo (Ctrl+Y)"><Redo2 size={16} /></button>
        <button type="button" aria-label="Hold to see the picture as it is" title="Hold to see the picture as it is" data-testid="backdrop-compare"
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setBench({ compare: true }); }} onLostPointerCapture={() => setBench({ compare: false })}
          onKeyDown={(e) => { if (e.key === " ") { e.preventDefault(); setBench({ compare: true }); } }} onKeyUp={() => setBench({ compare: false })}><Eye size={16} /></button>
        <button type="button" onClick={() => setBench({ open: false })} aria-label="Close" title="Close" data-testid="backdrop-close"><X size={16} /></button>
      </header>

      <div className="bdc-looks" role="group" aria-label="Ready-made looks" onWheel={(e) => { if (e.deltaY) e.currentTarget.scrollLeft += e.deltaY; }}>
        {PRESETS.map((p) => (
          <button key={p.id} type="button" aria-pressed={Object.entries(p.look).every(([key, value]) => look[key as keyof Look] === value)} onClick={() => applyPreset(p.id)} data-testid={`backdrop-preset-${p.id}`}>
            <span className="bdc-chip"><img src={item.thumb} alt="" draggable={false} style={hint(p.look, item)} />{p.look.wash ? <i style={{ background: item.tint, opacity: p.look.wash / 110 }} /> : null}</span>
            {p.name}
          </button>
        ))}
      </div>

      <div className="bdc-tabs" role="tablist" aria-label="Settings">
        {TABS.map((name) => <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)} data-testid={`backdrop-tab-${name.toLowerCase()}`}>{name}</button>)}
      </div>

      <div className="bdc-body" role="tabpanel" aria-label={tab}>
        {tab === "Picture" ? <>
          <div className="bdc-row">
            <Choice label="Size" value={look.fit} options={[{ id: "fill", name: "Fill window" }, { id: "whole", name: "Whole picture" }]} onPick={(fit) => setLook({ fit })} />
          </div>
          <div className="bdc-row">
            <button type="button" className="bdc-button" onClick={() => setBench({ placing: true })} data-testid="backdrop-move"><Move size={15} aria-hidden="true" />Move it by hand</button>
            <button type="button" className="bdc-button" aria-pressed={look.flip} onClick={() => setLook({ flip: !look.flip })} data-testid="backdrop-flip"><FlipHorizontal2 size={15} aria-hidden="true" />Flip</button>
          </div>
          {slider("zoom", "Zoom", (v) => `${v.toFixed(2)}×`, 0.01)}
          {slider("blur", "Blur", off, 0.5)}
          {slider("sharp", "Sharpness", off)}
          <Quality item={item} />
          {slider("fade", "Fade out", (v) => (v ? percent(v) : "Off"))}
          {look.fade ? <Choice label="Fade from" value={look.fadeFrom} options={FADES} onPick={(fadeFrom) => setLook({ fadeFrom })} /> : null}
        </> : null}

        {tab === "Light" ? <>
          {slider("dim", look.tone === "dark" ? "Darkness" : "Lightness", percent)}
          {slider("light", "Brightness", plus)}
          {slider("contrast", "Contrast", plus)}
          {slider("grain", "Film grain", off)}
        </> : null}

        {tab === "Colour" ? <>
          {slider("colour", "Colour strength", (v) => (v ? percent(v) : "Grey"))}
          {slider("warmth", "Warmth", (v) => (v ? `${plus(v)}` : "0"))}
          {slider("wash", "One colour over it", (v) => (v ? percent(v) : "Off"))}
          {look.wash ? <Swatches label="Which colour" value={look.washColour} item={item} onPick={(washColour) => setLook({ washColour })} /> : null}
          <h3>Buttons and links</h3>
          <Swatches label="Colour of buttons and links" value={look.accent} item={item} onPick={(accent) => setLook({ accent })} />
        </> : null}

        {tab === "Glass" ? <>
          <Choice label="Glass" value={look.tone} options={[{ id: "dark", name: "Dark glass" }, { id: "light", name: "Light glass" }]} onPick={(tone) => setLook({ tone })} />
          {slider("glass", "See-through where you write", percent)}
          {slider("side", "See-through side panels", percent)}
          {slider("glassTint", "Colour in the glass", off)}
          {slider("lines", "Lines between panels", off)}
          {slider("shadow", "Shadow behind words", off)}
          <p>The glass turns more solid by itself where words would be hard to read.</p>
        </> : null}

        {tab === "Motion" ? <>
          {slider("drift", "Slow drift", off)}
          {item.kind !== "still" ? <>
            {slider("speed", "Speed", (v) => `${v}×`, 0.05)}
            <Switch name="Play" on={shelf.playing} onChange={setPlaying} testId="backdrop-play" />
          </> : null}
          {item.kind !== "still" || look.drift ? <Switch name="Pause while I use another app" on={shelf.rest} onChange={setRest} /> : null}
          {item.kind === "still" ? <p>Slow drift brings a still picture to life. Videos and GIFs get speed and play here too.</p> : null}
        </> : null}
      </div>

      <footer>
        <button type="button" onClick={makeItNice} title="Picks settings that suit this picture" data-testid="backdrop-auto"><Wand2 size={15} aria-hidden="true" />Auto</button>
        <button type="button" onClick={resetLook} data-testid="backdrop-reset">Start over</button>
        <button type="button" className="is-main" disabled={saved} onClick={() => saveLook("")} data-testid="backdrop-save"><Bookmark size={15} aria-hidden="true" />{saved ? "Saved" : "Save"}</button>
      </footer>
    </aside>,
    document.body,
  );
}

/** Roughly how a ready-made look changes the small copy. */
function hint(look: Omit<Look, "x" | "y" | "zoom" | "fit" | "flip" | "speed" | "tone">, item: Backdrop): CSSProperties {
  const dim = (item.look.tone === "dark" ? 1 - look.dim / 130 : 1 + look.dim / 160) * 2 ** ((look.light / 100) * 0.64);
  return { filter: `saturate(${look.colour}%) sepia(${Math.max(0, look.warmth) / 130}) hue-rotate(${look.warmth < 0 ? -look.warmth * -0.25 : 0}deg) brightness(${dim}) contrast(${1 + (look.contrast / 100) * 0.7}) blur(${look.blur / 9}px)` };
}

function Choice<T extends string>({ label, value, options, onPick }: { label: string; value: T; options: readonly { id: T; name: string }[]; onPick: (id: T) => void }) {
  return (
    <div className="bdc-choice" role="group" aria-label={label}>
      {options.map((o) => <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onPick(o.id)} data-testid={`backdrop-${o.id}`}>{o.name}</button>)}
    </div>
  );
}

function Switch({ name, on, onChange, testId }: { name: string; on: boolean; onChange: (on: boolean) => void; testId?: string }) {
  return <button type="button" className="bdc-switch" role="switch" aria-checked={on} onClick={() => onChange(!on)} data-testid={testId}>{name}<i aria-hidden="true" /></button>;
}

function Swatches({ label, value, item, onPick }: { label: string; value: string; item: Backdrop; onPick: (colour: string) => void }) {
  const own = value !== "" && !item.palette.includes(value);
  const dot = (colour: string) => ({ "--dot": colour }) as CSSProperties;
  return (
    <div className="bdc-swatches" role="group" aria-label={label}>
      <button type="button" className="is-own" aria-pressed={value === ""} style={dot(item.tint)} onClick={() => onPick("")}>From picture</button>
      {item.palette.map((colour) => <button key={colour} type="button" className="bdc-dot" aria-label={`Colour ${colour}`} aria-pressed={value === colour} style={dot(colour)} onClick={() => onPick(colour)} />)}
      <label className="bdc-dot is-any" data-on={own || undefined} style={own ? dot(value) : undefined} title="Any colour">
        <input type="color" aria-label="Any colour" value={value || item.tint} onChange={(e) => onPick(e.target.value)} data-testid="backdrop-any-colour" />
      </label>
    </div>
  );
}

/** Says honestly how sharp this picture can be on this screen. */
function Quality({ item }: { item: Backdrop }) {
  const screen = { width: innerWidth * devicePixelRatio, height: innerHeight * devicePixelRatio };
  const times = enlargement(item, screen, item.look);
  const size = `${item.width} × ${item.height}`;
  return (
    <p className="bdc-quality" data-low={times > 1.6 || undefined}>
      {times <= 1.05 ? `${size}. Every pixel of this window is sharp.`
        : times <= 1.6 ? `${size}. Enlarged a little, and sharpened to make up for it.`
          : `${size} is small for this window: it is enlarged ${times.toFixed(1)} times. ${item.look.fit === "fill" ? "“Whole picture” keeps it sharper, and so does a larger copy." : "A larger copy will look sharper."}`}
    </p>
  );
}

// ---- moving the picture by hand ----

/** The app steps aside and the picture itself can be dragged and zoomed. */
function MovePicture({ item }: { item: Backdrop }) {
  const latest = useRef(item);
  latest.current = item;
  const surface = useRef<HTMLDivElement>(null);
  const grip = useRef<{ x: number; y: number } | null>(null);
  const done = () => setBench({ placing: false });
  useEffect(() => {
    surface.current?.focus();
    const el = surface.current!;
    // Zooms around the pointer, so what is under it stays there.
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const { look } = latest.current;
      const zoom = Math.min(MAX_ZOOM, Math.max(1, look.zoom * Math.exp(-event.deltaY * 0.0014)));
      const window_ = { width: innerWidth, height: innerHeight };
      const from = [event.clientX - window_.width / 2, event.clientY - window_.height / 2], grow = zoom / look.zoom - 1;
      setLook({ zoom, ...pan({ ...look, zoom }, { dx: -from[0] * grow, dy: -from[1] * grow }, window_, latest.current) });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);
  const shift = (dx: number, dy: number) => setLook(pan(latest.current.look, { dx, dy }, { width: innerWidth, height: innerHeight }, latest.current));
  const nudge: Record<string, [number, number]> = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] };
  return (
    <div className="bdc-move" ref={surface} tabIndex={0} role="group" aria-label="Drag to move the picture, scroll to zoom, Enter when done" data-testid="backdrop-surface"
      onPointerDown={(e) => { if ((e.target as Element).closest("button")) return; e.currentTarget.setPointerCapture(e.pointerId); grip.current = { x: e.clientX, y: e.clientY }; }}
      onPointerMove={(e) => { if (!grip.current) return; const { x, y } = grip.current; grip.current = { x: e.clientX, y: e.clientY }; shift(e.clientX - x, e.clientY - y); }}
      onPointerUp={() => { grip.current = null; }} onPointerCancel={() => { grip.current = null; }}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(); } else if (nudge[e.key]) { e.preventDefault(); shift(...nudge[e.key]); } }}>
      <div className="bdc-move-bar">
        <span>Drag to move, scroll to zoom</span>
        <button type="button" onClick={() => setLook({ x: 50, y: 50, zoom: 1 })}>Centre</button>
        <button type="button" className="is-main" onClick={done} data-testid="backdrop-move-done">Done</button>
      </div>
    </div>
  );
}

// ---- where the panel is ----

type Point = { x: number; y: number };
const inside = (p: Point, panel: HTMLElement): Point => ({
  x: Math.min(innerWidth - panel.offsetWidth - 8, Math.max(8, p.x)),
  y: Math.min(innerHeight - Math.min(panel.offsetHeight, 220) - 8, Math.max(44, p.y)),
});

function usePanelPlace(panel: { current: HTMLElement | null }) {
  const [at, setAt] = useState<Point | null>(() => {
    try { const p = JSON.parse(localStorage.getItem(PLACE_KEY) ?? "null") as Point | null; return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null; } catch { return null; }
  });
  useLayoutEffect(() => {
    const keep = () => setAt((p) => (p && panel.current ? inside(p, panel.current) : p));
    keep();
    window.addEventListener("resize", keep);
    return () => window.removeEventListener("resize", keep);
  }, []);
  return [at, setAt] as const;
}

function dragPanel(event: ReactPointerEvent<HTMLElement>, panel: HTMLElement, move: (p: Point) => void) {
  if (event.button !== 0 || (event.target as Element).closest("button")) return;
  const handle = event.currentTarget, box = panel.getBoundingClientRect();
  const from = { x: event.clientX - box.left, y: event.clientY - box.top };
  handle.setPointerCapture(event.pointerId);
  let last: Point | null = null;
  const follow = (e: PointerEvent) => { last = inside({ x: e.clientX - from.x, y: e.clientY - from.y }, panel); move(last); };
  const end = () => {
    handle.removeEventListener("pointermove", follow);
    if (last) try { localStorage.setItem(PLACE_KEY, JSON.stringify(last)); } catch { /* it stays for now */ }
  };
  handle.addEventListener("pointermove", follow);
  handle.addEventListener("lostpointercapture", end, { once: true });
}
