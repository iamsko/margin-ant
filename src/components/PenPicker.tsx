// Choosing a highlight pen: four pens shown with the stroke they leave, their colours, and two shortcuts.
// It appears beside selected words (PenFloat) and in the Format menu.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import { Eraser, Focus } from "lucide-react";
import { HIGHLIGHT_SWATCHES } from "../lib/highlight";
import { penInk, PENS, penStyle, wantPen, type PenChoice, type PenId } from "../lib/pens";
import "../styles/pens.css";

export interface PenActions {
  choice: PenChoice;
  /** What the selected words have now, if they are highlighted. */
  current: { pen: PenId; colour: string } | null;
  onPaint: (pen: PenId, colour: string) => void;
  onClear: () => void;
  /** Crosses out the rest of the paragraph, so only the selected words are left. Not in Markdown. */
  onKeepOnly?: () => void;
}

export function PenPicker({ choice, current, onPaint, onClear, onKeepOnly }: PenActions) {
  const pen = current?.pen ?? choice.pen;
  const colour = current?.colour ?? choice.colours[pen];
  useEffect(() => { for (const p of PENS) wantPen(p.id, choice.colours[p.id]); }, [choice]);
  const own = !HIGHLIGHT_SWATCHES.some((s) => s.color.toLowerCase() === colour.toLowerCase());
  return (
    <div className="pen-picker">
      <div className="pen-row" role="group" aria-label="Pens">
        {PENS.map((p) => {
          const shown = choice.colours[p.id];
          return (
            <button key={p.id} type="button" title={p.about} aria-pressed={current?.pen === p.id} onClick={() => onPaint(p.id, shown)} data-testid={`pen-${p.id}`}>
              <mark data-color={shown} data-pen={p.id === "marker" ? undefined : p.id} ref={(el) => { el?.setAttribute("style", penStyle(p.id, shown)); }}>words</mark>
              <span>{p.name}</span>
            </button>
          );
        })}
      </div>
      <div className="pen-colours" role="group" aria-label="Colours">
        {HIGHLIGHT_SWATCHES.map((s) => (
          <button key={s.color} type="button" title={s.name} aria-label={s.name} aria-pressed={!!current && colour.toLowerCase() === s.color.toLowerCase()} style={{ ["--dot" as string]: penInk(pen, s.color) }}
            onClick={() => onPaint(pen, s.color)} data-testid={`pen-colour-${s.name.toLowerCase()}`}><i /></button>
        ))}
        <label title="Any colour" aria-pressed={!!current && own}><i /><input type="color" aria-label="Any colour" value={/^#[0-9a-f]{6}$/i.test(colour) ? colour : "#d92e20"} onChange={(e) => onPaint(pen, e.target.value)} data-testid="pen-colour-any" /></label>
      </div>
      <div className="pen-more">
        {onKeepOnly ? <button type="button" onClick={onKeepOnly} title="Cross out everything else in this paragraph" data-testid="pen-keep-only"><Focus size={15} />Keep only this</button> : <span />}
        <button type="button" onClick={onClear} disabled={!current} data-testid="pen-clear"><Eraser size={15} />Remove</button>
      </div>
    </div>
  );
}

/** Shows the picker beside selected words, once the person has finished selecting. */
export function PenFloat({ editor, ...actions }: PenActions & { editor: Editor }) {
  const [spot, setSpot] = useState<{ left: number; right: number; top: number; bottom: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const dismissed = useRef("");

  useEffect(() => {
    const page = editor.view.dom;
    let timer = 0, holding = false;
    const words = () => {
      const { selection, doc } = editor.state;
      if (!(selection instanceof TextSelection) || selection.empty || !doc.textBetween(selection.from, selection.to, " ").trim()) return null;
      if (selection.$from.parent.type.spec.code) return null;
      return selection;
    };
    const look = () => {
      window.clearTimeout(timer);
      const selected = words();
      if (!selected) { setSpot(null); dismissed.current = ""; return; }
      timer = window.setTimeout(() => {
        const now = words();
        if (holding || !now || !editor.view.hasFocus() || document.querySelector(".bar-panel, .popup-menu")) return;
        if (dismissed.current === `${now.from}-${now.to}`) return;
        const a = editor.view.coordsAtPos(now.from), b = editor.view.coordsAtPos(now.to, -1), oneLine = Math.abs(a.top - b.top) < 4;
        const pane = page.closest(".editor-scroll")?.getBoundingClientRect();
        // Selected words that are scrolled away get no picker.
        if (pane && (b.bottom < pane.top || a.top > pane.bottom)) return;
        const text = page.getBoundingClientRect();
        setSpot({ left: oneLine ? a.left : text.left, right: oneLine ? b.right : text.left + Math.min(text.width, 520), top: Math.max(a.top, pane?.top ?? 0), bottom: Math.min(b.bottom, pane?.bottom ?? innerHeight) });
      }, 140);
    };
    const down = (e: PointerEvent) => { if (box.current?.contains(e.target as Node)) return; holding = page.contains(e.target as Node); setSpot(null); };
    const up = () => { if (holding) { holding = false; look(); } };
    const hide = (e?: Event) => { if (!(e && box.current?.contains(e.target as Node))) setSpot(null); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !box.current) return;
      const { from, to } = editor.state.selection;
      dismissed.current = `${from}-${to}`;
      setSpot(null);
    };
    editor.on("selectionUpdate", look);
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("scroll", hide, true);
    page.addEventListener("contextmenu", hide);
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", hide);
    return () => {
      window.clearTimeout(timer);
      editor.off("selectionUpdate", look);
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("scroll", hide, true);
      page.removeEventListener("contextmenu", hide);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", hide);
    };
  }, [editor]);

  // While the picker is open the stroke shows through the selection.
  useEffect(() => {
    const prose = editor.view.dom.closest<HTMLElement>(".folio-prose");
    if (!prose) return;
    prose.toggleAttribute("data-penning", !!spot);
    return () => prose.removeAttribute("data-penning");
  }, [editor, spot]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !spot) return;
    const { offsetWidth: w, offsetHeight: h } = el;
    const above = spot.top - h - 10 >= 8;
    const middle = (spot.left + spot.right) / 2;
    el.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, middle - w / 2))}px`;
    el.style.top = `${above ? spot.top - h - 10 : Math.min(innerHeight - h - 8, spot.bottom + 10)}px`;
    el.style.setProperty("--from", above ? "6px" : "-6px");
  }, [spot]);

  if (!spot) return null;
  return createPortal(
    <div ref={box} className="pen-float" role="toolbar" aria-label="Highlight" onMouseDown={(e) => { if (!(e.target as Element).closest("input")) e.preventDefault(); }} data-testid="pen-float">
      <PenPicker {...actions} onKeepOnly={actions.onKeepOnly && (() => { actions.onKeepOnly!(); setSpot(null); })} />
    </div>, document.body);
}
