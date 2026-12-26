// A slider that is one wide bar: the whole bar can be grabbed, and its name and value sit inside it.
// It follows the pointer exactly, holds on briefly at its normal value, moves finely with Shift, takes a typed number
// (click the value), and goes back to normal with a double-click.
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import "../styles/bar-slider.css";

interface Props {
  name: string; value: number; min: number; max: number; step?: number;
  /** The value it has before anyone touches it. The bar fills from here when it lies inside the range. */
  normal: number;
  shown?: (value: number) => string;
  onChange: (value: number) => void;
  testId?: string;
}

export function BarSlider({ name, value, min, max, step = 1, normal, shown = String, onChange, testId }: Props) {
  const bar = useRef<HTMLDivElement>(null);
  const grip = useRef<{ x: number; at: number; fine: boolean; moved: boolean } | null>(null);
  const [held, setHeld] = useState(false);
  const [typing, setTyping] = useState(false);
  const share = (v: number) => (v - min) / (max - min);
  const tidy = (v: number) => Math.min(max, Math.max(min, Number((Math.round(v / step) * step).toFixed(4))));
  // Middle values, such as normal brightness, fill to either side. The others fill from the left.
  const origin = min < 0 ? share(0) : 0;
  const here = share(value);
  const changed = Math.abs(value - normal) > step / 2;

  const follow = (event: PointerEvent) => {
    const from = grip.current;
    if (!from) return;
    const { left, width } = bar.current!.getBoundingClientRect();
    if (event.shiftKey !== from.fine) { from.x = event.clientX; from.at = value; from.fine = event.shiftKey; }
    const wanted = from.fine ? from.at + ((event.clientX - from.x) / width) * (max - min) * 0.15 : min + ((event.clientX - left) / width) * (max - min);
    const near = !from.fine && normal !== min && Math.abs(share(wanted) - share(normal)) * width < 5;
    const next = tidy(near ? normal : wanted);
    if (next !== value) onChange(next);
  };
  const down = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as Element).closest("button, input")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    grip.current = { x: event.clientX, at: value, fine: event.shiftKey, moved: false };
    setHeld(true);
    // Glass panels fade between colours elsewhere. Under the hand every change has to be there at once.
    document.documentElement.setAttribute("data-tuning", "");
    follow(event);
  };
  const up = () => { grip.current = null; setHeld(false); document.documentElement.removeAttribute("data-tuning"); };
  const key = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget) return;
    const by = event.shiftKey ? 10 : 1;
    const to: Record<string, number> = { ArrowRight: value + step * by, ArrowUp: value + step * by, ArrowLeft: value - step * by, ArrowDown: value - step * by, Home: min, End: max, Backspace: normal, Delete: normal };
    if (event.key === "Enter") { setTyping(true); return; }
    if (!(event.key in to)) return;
    event.preventDefault();
    onChange(tidy(to[event.key]));
  };
  const typed = (text: string) => {
    setTyping(false);
    const number = Number(text.replace(",", ".").replace(/[^\d.+-]/g, ""));
    if (text.trim() && Number.isFinite(number)) onChange(tidy(number));
  };

  return (
    <div className="bar" ref={bar} role="slider" tabIndex={0} aria-label={name} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={shown(value)}
      data-held={held || undefined} data-testid={testId} title="Double-click to put it back"
      onPointerDown={down} onPointerMove={follow} onPointerUp={up} onPointerCancel={up} onLostPointerCapture={up} onKeyDown={key}
      onDoubleClick={(event) => { if (!(event.target as Element).closest("button, input")) onChange(normal); }}>
      <i className="bar-fill" style={{ left: `${Math.min(origin, here) * 100}%`, width: `${Math.abs(here - origin) * 100}%` }} />
      {origin > 0 ? <i className="bar-middle" style={{ left: `${origin * 100}%` }} /> : null}
      <i className="bar-edge" style={{ left: `${here * 100}%` }} />
      <span className="bar-name" data-changed={changed || undefined}>{name}</span>
      {typing
        ? <input className="bar-type" autoFocus defaultValue={String(value)} aria-label={`${name}, number`} onFocus={(e) => e.target.select()} onBlur={(e) => typed(e.target.value)}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") typed(e.currentTarget.value); if (e.key === "Escape") setTyping(false); }} />
        : <button type="button" className="bar-value" tabIndex={-1} aria-hidden="true" title="Type a number" onClick={() => setTyping(true)}>{shown(value)}</button>}
    </div>
  );
}
