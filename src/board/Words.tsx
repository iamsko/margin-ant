// Text and notes on the board. Each one redraws only when it changes itself, so moving or drawing never touches them.
import { memo, useLayoutEffect, useRef } from "react";
import type { CSSProperties } from "react";
import { FONT_STACKS, penColor, stickyFill, stickyInk } from "./svg";
import { Inked } from "./Inked";
import type { Item } from "./model";

export type Words = Extract<Item, { t: "text" | "sticky" }>;
export const isWords = (i: Item): i is Words => i.t === "text" || i.t === "sticky";

function lookOf(it: Words, dark: boolean): CSSProperties {
  const k = it.k ?? 1;
  const base: CSSProperties = { transform: `translate(${it.x}px, ${it.y}px)`, fontFamily: FONT_STACKS[it.font ?? "sans"], fontStyle: it.italic ? "italic" : "normal", textAlign: it.align ?? "left" };
  if (it.t === "sticky") return { ...base, width: it.w, minHeight: it.h, padding: `${12 * k}px ${14 * k}px`, borderRadius: 6 * k, background: stickyFill(it.color, dark), color: dark ? "#ececf1" : stickyInk, fontSize: it.size ?? 16, fontWeight: it.bold ? 700 : 400 };
  return { ...base, fontSize: it.size, color: penColor(it.color, dark), fontWeight: it.bold ? 700 : 500, ...(it.fixed ? { width: it.w } : { width: "max-content", maxWidth: 640 * k }) };
}

interface Props {
  it: Words; dark: boolean; editing: boolean;
  /** Told the real size of the words, for picking, arrows and export. */
  onSize: (id: string, w: number, h: number) => void;
  onDone: (id: string, text: string) => void;
}

export const WordsItem = memo(function WordsItem({ it, dark, editing, onSize, onDone }: Props) {
  const box = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { const el = box.current; if (el && el.offsetWidth) onSize(it.id, el.offsetWidth, el.offsetHeight); });
  useLayoutEffect(() => {
    const el = field.current;
    if (!editing || !el) return;
    // Focus comes at once, so not even the first letter is lost.
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editing]);
  if (!editing) return <div ref={box} data-id={it.id} className={`wb-item wb-${it.t}${it.font === "ink" ? " is-ink" : ""}`} style={lookOf(it, dark)}>{it.font === "ink" ? <Inked text={it.text} seed={it.id} /> : it.text}</div>;
  return (
    <textarea ref={field} data-id={it.id} className={`wb-item wb-${it.t} is-editing${it.t === "text" && !it.fixed ? " is-auto" : ""}`} style={lookOf(it, dark)} defaultValue={it.text}
      placeholder={it.t === "sticky" ? "Note" : "Type"} aria-label={it.t === "sticky" ? "Note" : "Text"} spellCheck={false} rows={1}
      onBlur={e => onDone(it.id, e.currentTarget.value)}
      onKeyDown={e => { e.stopPropagation(); if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) { e.preventDefault(); onDone(it.id, e.currentTarget.value); } }}
      onPointerDown={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} />
  );
});
