// The dock: six tools, the colour in hand, and a menu. A tool's options stay shut until they are asked for,
// by pressing the tool again or the colour.
import type { ReactNode } from "react";
import { Brush, Eraser, Highlighter, MoreHorizontal, MousePointer2, MoveUpRight, PenLine, Pencil, PenTool, Shapes, StickyNote, Type } from "lucide-react";
import { PEN_LIST, type Dash, type Pen, type ShapeKind } from "./model";
import { ShapeControls } from "./ShapeControls";
import type { Paint } from "./style";
import { Swatches } from "./Swatches";

export type Tool = "select" | "move" | "pen" | "shape" | "arrow" | "text" | "note" | "eraser";

interface Props {
  tool: Tool; onTool: (t: Tool) => void;
  pen: Pen; onPen: (p: Pen) => void;
  shape: ShapeKind; onShape: (s: ShapeKind) => void;
  paint: Paint; onPaint: (p: Paint) => void;
  dash: Dash; onDash: (d: Dash) => void;
  color: string; shown: string; onColor: (c: string) => void;
  size: number; onSize: (n: number) => void;
  cardOpen: boolean; onCard: (open: boolean) => void;
  collapsed: boolean; onCollapsed: (c: boolean) => void;
  menuOpen: boolean; onMenu: () => void;
  menu: ReactNode;
}

type Icon = typeof Type;
const TOOLS: { id: Tool; label: string; key: string; Icon: Icon }[] = [
  { id: "select", label: "Select", key: "V", Icon: MousePointer2 },
  { id: "pen", label: "Draw", key: "P", Icon: PenLine },
  { id: "text", label: "Text", key: "T", Icon: Type },
  { id: "note", label: "Note", key: "N", Icon: StickyNote },
  { id: "shape", label: "Shapes", key: "S", Icon: Shapes },
  { id: "eraser", label: "Eraser", key: "E", Icon: Eraser },
];
const PENS: Record<string, { Icon: Icon; label: string }> = {
  pen: { Icon: PenTool, label: "Pen" }, pencil: { Icon: Pencil, label: "Pencil" }, marker: { Icon: Brush, label: "Marker" }, highlighter: { Icon: Highlighter, label: "Highlighter" },
};

export function Toolbar(p: Props) {
  const shut = p.collapsed, shaping = p.tool === "shape" || p.tool === "arrow";
  const lit = (id: Tool) => p.tool === id || (id === "shape" && p.tool === "arrow");
  const pick = (t: Tool) => {
    if (lit(t) && (t === "pen" || t === "shape")) { p.onCard(!p.cardOpen); return; }
    p.onTool(t);
    p.onCard(t === "shape");
  };
  if (shut) return (
    <button type="button" className="wb-card wb-nub" aria-label="Show the tools" title="Show the tools" onClick={() => p.onCollapsed(false)}><i style={{ background: p.shown }} /></button>
  );
  return (
    <div className="wb-card wb-dock" role="toolbar" aria-label="Board tools">
      {p.cardOpen ? (
        <div className="wb-card wb-panel" role="group" aria-label="Options">
          {p.tool === "pen" ? (
            <div className="wb-seg" role="radiogroup" aria-label="Pen">
              {PEN_LIST.map(id => { const { Icon, label } = PENS[id]; return <button key={id} type="button" role="radio" aria-checked={p.pen === id} title={label} aria-label={label} className={p.pen === id ? "is-on" : ""} onClick={() => p.onPen(id)}><Icon size={17} strokeWidth={1.7} /></button>; })}
            </div>
          ) : null}
          {shaping ? (
            <ShapeControls kind={p.tool === "arrow" ? "arrow" : p.shape} onKind={k => { p.onShape(k); if (p.tool !== "shape") p.onTool("shape"); }} paint={p.paint} onPaint={p.onPaint} dash={p.dash} onDash={p.onDash}
              arrow={<button type="button" role="radio" aria-checked={p.tool === "arrow"} aria-label="Arrow" title="Arrow (A)" className={p.tool === "arrow" ? "is-on" : ""} onClick={() => p.onTool("arrow")}><MoveUpRight size={18} strokeWidth={1.6} /></button>} />
          ) : null}
          {p.tool === "pen" || p.tool === "shape" ? (
            <input type="range" min={1} max={40} value={p.size} onChange={e => p.onSize(Number(e.target.value))} aria-label="Thickness" title="Thickness" style={{ ["--fill" as string]: `${((p.size - 1) / 39) * 100}%` }} />
          ) : null}
          <Swatches color={p.color} onColor={p.onColor} />
        </div>
      ) : null}
      {TOOLS.map(({ id, label, key, Icon }) => (
        <button key={id} type="button" className={`wb-tbtn${lit(id) ? " is-on" : ""}`} aria-label={label} aria-pressed={lit(id)} title={`${label} (${key})`} onClick={() => pick(id)}><Icon size={19} strokeWidth={1.6} /></button>
      ))}
      <span className="wb-dsep" aria-hidden="true" />
      <button type="button" className={`wb-tbtn wb-dot${p.cardOpen ? " is-lit" : ""}`} aria-label="Colour and options" aria-expanded={p.cardOpen} title="Colour and options" onClick={() => p.onCard(!p.cardOpen)}><i style={{ background: p.shown }} /></button>
      <button type="button" className={`wb-tbtn${p.menuOpen ? " is-lit" : ""}`} aria-label="Boards and more" aria-expanded={p.menuOpen} title="Boards" onClick={p.onMenu}><MoreHorizontal size={19} strokeWidth={1.6} /></button>
      {p.menu}
    </div>
  );
}
