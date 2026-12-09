// The dock: one quiet row of tools at the bottom. The tool in hand has a small panel above it for its options.
// The row can fold down to a single dot, and it steps aside while you draw.
import type { ReactNode } from "react";
import { Brush, ChevronDown, Circle, Eraser, Hand, Highlighter, MoreHorizontal, MousePointer2, Pencil, PenTool, Shapes, Square, StickyNote, Triangle, Type, MoveUpRight } from "lucide-react";
import { PEN_LIST, type Pen, type ShapeKind } from "./model";
import { LinkControls, type LinkStyle } from "./LinkControls";
import { Swatches } from "./Swatches";

export { Swatches };

export type Tool = "select" | "move" | "pen" | "shape" | "arrow" | "text" | "eraser";
export type TextKind = "text" | "sticky";

interface Props {
  tool: Tool; onTool: (t: Tool) => void;
  pen: Pen; onPen: (p: Pen) => void;
  shape: ShapeKind; onShape: (s: ShapeKind) => void;
  filled: boolean; onFilled: (f: boolean) => void;
  textKind: TextKind; onTextKind: (k: TextKind) => void;
  color: string; onColor: (c: string) => void;
  size: number; onSize: (n: number) => void;
  cardOpen: boolean; onCard: (open: boolean) => void;
  collapsed: boolean; onCollapsed: (c: boolean) => void;
  menuOpen: boolean; onMenu: () => void;
  menu: ReactNode;
  /** How new arrows look, and whether an arrow is picked (its own card then holds the same controls). */
  lk: LinkStyle; onLk: (patch: Partial<LinkStyle>) => void; linkSelected: boolean;
}

const TOOLS: { id: Tool; label: string; key: string; Icon: typeof Hand }[] = [
  { id: "select", label: "Select", key: "V", Icon: MousePointer2 },
  { id: "move", label: "Hand", key: "H", Icon: Hand },
  { id: "pen", label: "Draw", key: "P", Icon: PenTool },
  { id: "shape", label: "Shapes", key: "S", Icon: Shapes },
  { id: "arrow", label: "Arrow", key: "A", Icon: MoveUpRight },
  { id: "text", label: "Text", key: "T", Icon: Type },
  { id: "eraser", label: "Eraser", key: "E", Icon: Eraser },
];

const PEN_ICON: Record<string, { Icon: typeof Hand; label: string }> = {
  pen: { Icon: PenTool, label: "Pen" }, pencil: { Icon: Pencil, label: "Pencil" }, marker: { Icon: Brush, label: "Marker" }, highlighter: { Icon: Highlighter, label: "Highlighter" },
};

export function Toolbar(p: Props) {
  const shut = p.collapsed;
  const index = TOOLS.findIndex(t => t.id === p.tool);
  const hasPanel = p.tool === "pen" || p.tool === "shape" || p.tool === "text" || p.tool === "arrow";
  const showPanel = !shut && p.cardOpen && hasPanel && !(p.tool === "arrow" && p.linkSelected);

  const pick = (t: Tool) => {
    if (p.tool === t && (t === "pen" || t === "shape" || t === "text" || t === "arrow")) p.onCard(!p.cardOpen);
    else { p.onTool(t); p.onCard(t === "pen" || t === "shape" || t === "text" || t === "arrow"); }
  };

  return (
    <div className={`wb-dockwrap${shut ? " is-shut" : ""}`}>
      <div className="wb-dock" role="toolbar" aria-label="Board tools" style={{ ["--i" as string]: index }}>
        {showPanel ? (
          <div className={`wb-panel${p.tool === "arrow" ? " wb-panel-wide" : ""}`} role="group" aria-label={`${TOOLS[index].label} options`}>
            {p.tool === "pen" ? (
              <div className="wb-seg" role="radiogroup" aria-label="Pen">
                {PEN_LIST.map(id => {
                  const { Icon, label } = PEN_ICON[id];
                  return <button key={id} type="button" role="radio" aria-checked={p.pen === id} title={label} aria-label={label} className={p.pen === id ? "is-on" : ""} onClick={() => p.onPen(id)}><Icon size={17} strokeWidth={1.7} /><em>{label}</em></button>;
                })}
              </div>
            ) : null}
            {p.tool === "shape" ? (
              <div className="wb-seg" role="radiogroup" aria-label="Shape">
                {([["rect", Square, "Box"], ["ellipse", Circle, "Oval"], ["triangle", Triangle, "Triangle"]] as const).map(([id, Icon, label]) => (
                  <button key={id} type="button" role="radio" aria-checked={p.shape === id} title={label} aria-label={label} className={p.shape === id ? "is-on" : ""} onClick={() => p.onShape(id)}><Icon size={17} strokeWidth={1.7} /><em>{label}</em></button>
                ))}
              </div>
            ) : null}
            {p.tool === "arrow" ? <LinkControls value={p.lk} onChange={p.onLk} /> : null}
            {p.tool === "text" ? (
              <div className="wb-seg" role="radiogroup" aria-label="Kind">
                {([["text", Type, "Text"], ["sticky", StickyNote, "Note"]] as const).map(([id, Icon, label]) => (
                  <button key={id} type="button" role="radio" aria-checked={p.textKind === id} title={label} aria-label={label} className={p.textKind === id ? "is-on" : ""} onClick={() => p.onTextKind(id)}><Icon size={17} strokeWidth={1.7} /><em>{label}</em></button>
                ))}
              </div>
            ) : null}

            {p.tool !== "text" && p.tool !== "arrow" ? (
              <div className="wb-row">
                <input type="range" min={1} max={40} value={p.size} onChange={e => p.onSize(Number(e.target.value))} aria-label="Thickness" style={{ ["--fill" as string]: `${((p.size - 1) / 39) * 100}%` }} />
                <span className="wb-dotprev" aria-hidden="true"><i style={{ width: 4 + p.size * 0.5, height: 4 + p.size * 0.5, background: p.color }} /></span>
              </div>
            ) : null}
            {p.tool === "shape" && p.shape !== "arrow" ? (
              <div className="wb-seg wb-seg-sm" role="radiogroup" aria-label="Fill">
                <button type="button" role="radio" aria-checked={!p.filled} className={!p.filled ? "is-on" : ""} onClick={() => p.onFilled(false)}>Outline</button>
                <button type="button" role="radio" aria-checked={p.filled} className={p.filled ? "is-on" : ""} onClick={() => p.onFilled(true)}>Tinted</button>
              </div>
            ) : null}
            {p.tool !== "arrow" ? <Swatches color={p.color} onColor={p.onColor} /> : null}
          </div>
        ) : null}

        <span className="wb-ind" aria-hidden="true" data-none={index < 0 || undefined} />
        {TOOLS.map(({ id, label, key, Icon }) => (
          <button key={id} type="button" tabIndex={shut ? -1 : 0} className={`wb-tbtn${p.tool === id ? " is-on" : ""}`} aria-label={label} aria-pressed={p.tool === id} title={`${label} (${key})`} onClick={() => pick(id)}>
            <Icon size={19} strokeWidth={1.6} />
          </button>
        ))}
        <span className="wb-dsep" aria-hidden="true" />
        <button type="button" tabIndex={shut ? -1 : 0} className={`wb-tbtn${p.menuOpen ? " is-lit" : ""}`} aria-label="Boards and more" aria-expanded={p.menuOpen} title="Boards" onClick={p.onMenu}><MoreHorizontal size={19} strokeWidth={1.6} /></button>
        <button type="button" tabIndex={shut ? -1 : 0} className="wb-tbtn" aria-label="Fold the tools away" title="Fold away" onClick={() => p.onCollapsed(true)}><ChevronDown size={18} strokeWidth={1.6} /></button>
        {shut ? null : p.menu}
      </div>
      <button type="button" className="wb-nub" tabIndex={shut ? 0 : -1} aria-label="Open the tools" title="Open the tools" onClick={() => p.onCollapsed(false)}>
        <span style={{ background: p.color }} />
      </button>
    </div>
  );
}
