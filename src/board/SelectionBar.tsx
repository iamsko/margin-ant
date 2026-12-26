// The one bar for whatever is picked. It sits by the thing itself and shows only the few choices that are used most;
// everything else opens from its first button.
import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { AlignCenter, AlignLeft, AlignRight, ArrowLeftRight, Bold, Copy, Italic, Minus, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { paintOf, type Dash, type Link, type Shape, type TextAlign, type TextFont } from "./model";
import type { Paint } from "./style";
import { FONT_STACKS, penColor } from "./svg";
import { LinkControls, type LinkStyle } from "./LinkControls";
import { ShapeControls } from "./ShapeControls";
import { Swatches } from "./Swatches";
import type { Words } from "./Words";

const FONTS: { id: TextFont; label: string }[] = [{ id: "sans", label: "Sans" }, { id: "serif", label: "Serif" }, { id: "mono", label: "Mono" }, { id: "hand", label: "Print" }, { id: "ink", label: "Ink pen" }];
const ALIGNS: { id: TextAlign; label: string; Icon: typeof AlignLeft }[] = [{ id: "left", label: "Left", Icon: AlignLeft }, { id: "center", label: "Centre", Icon: AlignCenter }, { id: "right", label: "Right", Icon: AlignRight }];

interface Props {
  style: CSSProperties; below: boolean; dark: boolean; editing: boolean;
  /** What is picked, sorted: only words, only one arrow, any shapes among it. */
  ids: string; words: Words[]; shapes: Shape[]; link?: Link; color: string;
  onColor: (c: string) => void;
  onWords: (patch: { font?: TextFont; align?: TextAlign; bold?: boolean; italic?: boolean }) => void;
  onStep: (dir: 1 | -1) => void;
  onShape: (patch: { paint?: Paint; dash?: Dash }) => void;
  onLink: (patch: Partial<LinkStyle>) => void;
  onLabel: (text: string) => void; onSwap: () => void;
  onCopy: () => void; onRemove: () => void;
}

export function SelectionBar(p: Props) {
  const [open, setOpen] = useState<"" | "more" | "color">("");
  useEffect(() => setOpen(""), [p.ids]);
  const toggle = (what: "more" | "color") => setOpen(o => (o === what ? "" : what));
  const { words, shapes, link } = p, first = words[0];
  const allBold = words.length > 0 && words.every(w => w.bold), allItalic = words.length > 0 && words.every(w => w.italic);
  const label = first ? "Text style" : link ? "Arrow style" : "Shape style";
  return (
    <div className={`wb-bar${p.below ? " is-below" : ""}`} style={p.style} role="toolbar" aria-label="Selection"
      onPointerDown={e => { if (!(e.target as HTMLElement).closest("input")) e.preventDefault(); }} onMouseDown={e => { if (!(e.target as HTMLElement).closest("input")) e.preventDefault(); }}>
      {open ? (
        <div className={`wb-card wb-bar-pop${link && open === "more" ? " is-wide" : ""}`}>
          {open === "color" ? <Swatches color={p.color} onColor={p.onColor} /> : null}
          {open === "more" && first ? <>
            <div className="wb-seg" role="radiogroup" aria-label="Font">
              {FONTS.map(f => <button key={f.id} type="button" role="radio" aria-checked={(first.font ?? "sans") === f.id} className={(first.font ?? "sans") === f.id ? "is-on" : ""} style={{ fontFamily: FONT_STACKS[f.id] }} aria-label={f.label} title={f.label} onClick={() => p.onWords({ font: f.id })}>Aa</button>)}
            </div>
            <div className="wb-seg" role="group" aria-label="Alignment">
              {ALIGNS.map(({ id, label, Icon }) => <button key={id} type="button" aria-pressed={(first.align ?? "left") === id} className={(first.align ?? "left") === id ? "is-on" : ""} aria-label={label} title={label} onClick={() => p.onWords({ align: id })}><Icon size={16} strokeWidth={1.7} /></button>)}
              <button type="button" aria-pressed={allItalic} className={allItalic ? "is-on" : ""} aria-label="Italic" title="Italic" onClick={() => p.onWords({ italic: !allItalic })}><Italic size={16} strokeWidth={1.7} /></button>
            </div>
          </> : null}
          {open === "more" && !first && shapes.length ? <ShapeControls paint={paintOf(shapes[0])} onPaint={paint => p.onShape({ paint })} dash={shapes[0].dash ?? "solid"} onDash={dash => p.onShape({ dash })} /> : null}
          {open === "more" && link ? <>
            <LinkControls value={{ route: link.route, head: link.head, tail: link.tail, dash: link.dash, size: link.size, color: link.color }} onChange={p.onLink} />
            <div className="wb-lc-foot">
              <input key={link.id} className="wb-linklabel" defaultValue={link.label ?? ""} placeholder="Label" aria-label="Label" spellCheck={false}
                onBlur={e => p.onLabel(e.currentTarget.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }} />
              <button type="button" onClick={p.onSwap} aria-label="Swap the ends" title="Swap the ends"><ArrowLeftRight size={15} strokeWidth={1.6} /></button>
            </div>
          </> : null}
        </div>
      ) : null}
      <div className="wb-card wb-bar-row">
        {first ? <button type="button" className={`wb-bar-aa${open === "more" ? " is-lit" : ""}`} aria-label={label} title={label} aria-expanded={open === "more"} style={{ fontFamily: FONT_STACKS[first.font ?? "sans"] }} onClick={() => toggle("more")}>Aa</button>
          : link || shapes.length ? <button type="button" className={open === "more" ? "is-lit" : ""} aria-label={label} title={label} aria-expanded={open === "more"} onClick={() => toggle("more")}><SlidersHorizontal size={16} strokeWidth={1.7} /></button> : null}
        {first ? <>
          <button type="button" onClick={() => p.onStep(-1)} aria-label="Smaller text" title="Smaller"><Minus size={15} strokeWidth={1.7} /></button>
          <button type="button" onClick={() => p.onStep(1)} aria-label="Bigger text" title="Bigger"><Plus size={15} strokeWidth={1.7} /></button>
          <button type="button" className={allBold ? "is-lit" : ""} aria-pressed={allBold} onClick={() => p.onWords({ bold: !allBold })} aria-label="Bold" title="Bold"><Bold size={15} strokeWidth={2} /></button>
        </> : null}
        <button type="button" className={`wb-dot${open === "color" ? " is-lit" : ""}`} aria-label="Colour" title="Colour" aria-expanded={open === "color"} onClick={() => toggle("color")}><i style={{ background: penColor(p.color, p.dark) }} /></button>
        {p.editing ? null : <>
          {link ? null : <button type="button" onClick={p.onCopy} aria-label="Duplicate" title="Duplicate (Ctrl D)"><Copy size={15} strokeWidth={1.7} /></button>}
          <button type="button" className="is-danger" onClick={p.onRemove} aria-label="Delete" title="Delete"><Trash2 size={15} strokeWidth={1.7} /></button>
        </>}
      </div>
    </div>
  );
}
