// The shape choices: which shape, how it is painted, and its line. Shared by the dock and the selection bar.
import type { ReactNode } from "react";
import type { Dash, ShapeKind } from "./model";
import { SHAPE_LIST, shapeOutline, type Paint } from "./style";

const SHAPE_NAMES: Record<Exclude<ShapeKind, "arrow">, string> = {
  rect: "Box", pill: "Pill", ellipse: "Oval", diamond: "Diamond", triangle: "Triangle", hexagon: "Hexagon", star: "Star", bubble: "Speech bubble",
};
const PAINT_NAMES: Record<Paint, string> = { outline: "Outline", tint: "Tinted", solid: "Solid" };
const DASH_NAMES: Record<Dash, string> = { solid: "Solid line", dashed: "Dashed line", dotted: "Dotted line" };

/** A shape drawn small, the way it will look on the board. */
export function ShapeGlyph({ kind, paint = "outline", dash = "solid" }: { kind: ShapeKind; paint?: Paint; dash?: Dash }) {
  const wide = kind === "rect" || kind === "pill" || kind === "ellipse" || kind === "bubble" || kind === "hexagon";
  const d = wide ? shapeOutline(kind, 1.5, 4, 17, 12) : shapeOutline(kind, 2, 2, 16, 16);
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
      <path d={d} fill={paint === "outline" ? "none" : "currentColor"} fillOpacity={paint === "solid" ? 1 : 0.22}
        stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round"
        strokeDasharray={dash === "dashed" ? "3 2.4" : dash === "dotted" ? "0.01 2.6" : undefined} />
    </svg>
  );
}

interface Props {
  kind?: ShapeKind; onKind?: (k: Exclude<ShapeKind, "arrow">) => void;
  paint: Paint; onPaint: (p: Paint) => void;
  dash: Dash; onDash: (d: Dash) => void;
  /** The arrow, offered first among the shapes. With it in hand there is no fill or line to choose. */
  arrow?: ReactNode;
}

export function ShapeControls({ kind, onKind, paint, onPaint, dash, onDash, arrow }: Props) {
  return (
    <div className="wb-shapeset">
      {onKind ? (
        <div className="wb-shapes" role="radiogroup" aria-label="Shape">
          {arrow}
          {SHAPE_LIST.map(id => (
            <button key={id} type="button" role="radio" aria-checked={kind === id} aria-label={SHAPE_NAMES[id]} title={SHAPE_NAMES[id]}
              className={kind === id ? "is-on" : ""} onClick={() => onKind(id)}>
              <ShapeGlyph kind={id} paint={paint} dash={dash} />
            </button>
          ))}
        </div>
      ) : null}
      {kind === "arrow" ? null : <div className="wb-shape-row">
        <div className="wb-seg wb-seg-sm" role="radiogroup" aria-label="Fill">
          {(["outline", "tint", "solid"] as Paint[]).map(p => (
            <button key={p} type="button" role="radio" aria-checked={paint === p} className={paint === p ? "is-on" : ""} onClick={() => onPaint(p)}>{PAINT_NAMES[p]}</button>
          ))}
        </div>
        <div className="wb-seg wb-seg-sm wb-dashes" role="radiogroup" aria-label="Line">
          {(["solid", "dashed", "dotted"] as Dash[]).map(d => (
            <button key={d} type="button" role="radio" aria-checked={dash === d} aria-label={DASH_NAMES[d]} title={DASH_NAMES[d]} className={dash === d ? "is-on" : ""} onClick={() => onDash(d)}>
              <svg width="22" height="10" viewBox="0 0 22 10" aria-hidden="true"><path d="M2 5H20" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeDasharray={d === "dashed" ? "4.5 3.5" : d === "dotted" ? "0.01 4" : undefined} /></svg>
            </button>
          ))}
        </div>
      </div>}
    </div>
  );
}
