// Everything about how an arrow looks: its route, both ends, its dashes, its width and its colour.
// The same controls serve the arrow tool's defaults and a single arrow that is picked.
import { CornerDownRight, Minus, Plus, Spline } from "lucide-react";
import type { Dash, Head, Route } from "./model";
import { Swatches } from "./Swatches";

export interface LinkStyle { route: Route; head: Head; tail: Head; dash: Dash; size: number; color: string }

const HEADS: { id: Head; label: string }[] = [{ id: "none", label: "Plain" }, { id: "arrow", label: "Arrow" }, { id: "open", label: "Open" }, { id: "dot", label: "Dot" }, { id: "bar", label: "Bar" }];
const ROUTES = [{ id: "straight", label: "Straight", Icon: Minus }, { id: "curve", label: "Curved", Icon: Spline }, { id: "elbow", label: "Elbow", Icon: CornerDownRight }] as const;
const DASHES: { id: Dash; label: string }[] = [{ id: "solid", label: "Solid" }, { id: "dashed", label: "Dashed" }, { id: "dotted", label: "Dotted" }];

/** A short line with the head on its right end; `flip` puts it on the left. */
function HeadGlyph({ kind, flip }: { kind: Head; flip?: boolean }) {
  const p = { stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, fill: "none" };
  return (
    <svg width="30" height="14" viewBox="0 0 30 14" aria-hidden="true" style={flip ? { transform: "scaleX(-1)" } : undefined}>
      {kind === "none" ? <path {...p} d="M3 7H27" /> : null}
      {kind === "arrow" ? <><path {...p} d="M3 7H17" /><path d="M27 7L17 2.5L19.5 7L17 11.5Z" fill="currentColor" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" /></> : null}
      {kind === "open" ? <><path {...p} d="M3 7H27" /><path {...p} d="M20 2.5L27 7L20 11.5" /></> : null}
      {kind === "dot" ? <><path {...p} d="M3 7H19" /><circle cx="23" cy="7" r="4.2" fill="currentColor" /></> : null}
      {kind === "bar" ? <><path {...p} d="M3 7H27" /><path {...p} d="M27 2.5V11.5" /></> : null}
    </svg>
  );
}
function DashGlyph({ kind }: { kind: Dash }) {
  return (
    <svg width="30" height="14" viewBox="0 0 30 14" aria-hidden="true">
      <path d="M3 7H27" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" strokeDasharray={kind === "dashed" ? "5 4" : kind === "dotted" ? "0.1 4.6" : undefined} />
    </svg>
  );
}

export function LinkControls({ value, onChange }: { value: LinkStyle; onChange: (patch: Partial<LinkStyle>) => void }) {
  const step = (d: number) => onChange({ size: Math.min(16, Math.max(0.5, Math.round((value.size + d) * 2) / 2)) });
  return (
    <div className="wb-lc">
      <div className="wb-seg" role="radiogroup" aria-label="Route">
        {ROUTES.map(({ id, label, Icon }) => (
          <button key={id} type="button" role="radio" aria-checked={value.route === id} title={label} aria-label={label} className={value.route === id ? "is-on" : ""} onClick={() => onChange({ route: id })}><Icon size={17} strokeWidth={1.7} /><em>{label}</em></button>
        ))}
      </div>

      <div className="wb-lc-line">
        <span className="wb-lc-label">Start</span>
        <div className="wb-seg wb-seg-ends" role="radiogroup" aria-label="Start">
          {HEADS.map(h => <button key={h.id} type="button" role="radio" aria-checked={value.tail === h.id} title={h.label} aria-label={`Start: ${h.label}`} className={value.tail === h.id ? "is-on" : ""} onClick={() => onChange({ tail: h.id })}><HeadGlyph kind={h.id} flip /></button>)}
        </div>
      </div>
      <div className="wb-lc-line">
        <span className="wb-lc-label">End</span>
        <div className="wb-seg wb-seg-ends" role="radiogroup" aria-label="End">
          {HEADS.map(h => <button key={h.id} type="button" role="radio" aria-checked={value.head === h.id} title={h.label} aria-label={`End: ${h.label}`} className={value.head === h.id ? "is-on" : ""} onClick={() => onChange({ head: h.id })}><HeadGlyph kind={h.id} /></button>)}
        </div>
      </div>

      <div className="wb-lc-line">
        <span className="wb-lc-label">Line</span>
        <div className="wb-seg wb-seg-ends wb-seg-3" role="radiogroup" aria-label="Line style">
          {DASHES.map(d => <button key={d.id} type="button" role="radio" aria-checked={value.dash === d.id} title={d.label} aria-label={d.label} className={value.dash === d.id ? "is-on" : ""} onClick={() => onChange({ dash: d.id })}><DashGlyph kind={d.id} /></button>)}
        </div>
      </div>

      <div className="wb-lc-line">
        <span className="wb-lc-label">Width</span>
        <div className="wb-lc-width">
          <button type="button" className="wb-lc-step" aria-label="Thinner" onClick={() => step(-0.5)}><Minus size={13} /></button>
          <input type="range" min={0.5} max={16} step={0.5} value={value.size} onChange={e => onChange({ size: Number(e.target.value) })} aria-label="Line width" style={{ ["--fill" as string]: `${((value.size - 0.5) / 15.5) * 100}%` }} />
          <button type="button" className="wb-lc-step" aria-label="Thicker" onClick={() => step(0.5)}><Plus size={13} /></button>
          <output className="wb-lc-out">{value.size % 1 ? value.size.toFixed(1) : value.size} px</output>
        </div>
      </div>

      <Swatches color={value.color} onColor={color => onChange({ color })} />
    </div>
  );
}
