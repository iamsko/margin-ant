// Small shared controls for the Calendar room: 
// a compact picker that opens a short list.
import { useEffect, useRef, useState, type ReactNode } from "react";

type Option<T> = { value: T; label: ReactNode; title?: string };

/** A button that opens a short list to choose from. */
export function Pick<T>({ value, options, onChange, label, children, scrollToValue }: {
  value: T; options: Option<T>[]; onChange: (value: T) => void; label: string; children: ReactNode; scrollToValue?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const list = wrap.current?.querySelector<HTMLElement>(".cal-pick-list");
    const chosen = list?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (scrollToValue && list && chosen) list.scrollTop = chosen.offsetTop - list.clientHeight / 2 + chosen.offsetHeight / 2;
    chosen?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [open, scrollToValue]);
  return (
    <span className="cal-pick" ref={wrap}
      onKeyDown={e => {
        if (!open) return;
        if (e.key === "Escape") { e.stopPropagation(); setOpen(false); }
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const items = Array.from(wrap.current?.querySelectorAll<HTMLButtonElement>(".cal-pick-list button") ?? []);
          const i = items.indexOf(document.activeElement as HTMLButtonElement);
          items[Math.max(0, Math.min(items.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
        }
      }}>
      <button type="button" className="cal-pick-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={label} onClick={() => setOpen(v => !v)}>
        {children}
      </button>
      {open && (
        <span className="cal-pick-list" role="listbox" aria-label={label}>
          {options.map((o, i) => (
            <button key={i} type="button" role="option" aria-selected={Object.is(o.value, value)}
              onClick={() => { onChange(o.value); setOpen(false); }}>{o.label}</button>
          ))}
        </span>
      )}
    </span>
  );
}
