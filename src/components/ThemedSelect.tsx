import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import "../styles/themed-select.css";

interface Props {
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
  label: string;
  testId?: string;
}

/**
 * A drop-down drawn by the app. The system's own list ignores the app theme,
 * which stands out most on Linux.
 */
export function ThemedSelect({ value, options, onChange, label, testId }: Props) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const current = options.find((option) => option.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);

  const choose = (next: string) => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
    onChange(next);
  };

  return (
    <div
      className="themed-select"
      ref={root}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (!open) {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
          }
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
          return;
        }
        const items = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []);
        const at = items.indexOf(document.activeElement as HTMLButtonElement);
        const moves: Record<string, number> = {
          ArrowDown: (at + 1) % items.length,
          ArrowUp: (at + items.length - 1) % items.length,
          Home: 0,
          End: items.length - 1,
        };
        if (moves[event.key] !== undefined) {
          event.preventDefault();
          items[moves[event.key]]?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        className="themed-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={`${label}: ${current.label}`}
        data-testid={testId}
        onClick={() => setOpen((was) => !was)}
      >
        <span>{current.label}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open && (
        <div className="themed-select-list" id={listId} role="listbox" aria-label={label}>
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === current.value}
              data-value={option.value}
              onClick={() => choose(option.value)}
            >
              <span>{option.label}</span>
              {option.value === current.value && <Check size={13} aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
