import { Children, Fragment, isValidElement, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import "../styles/app-select.css";

type Change = { target: { value: string }; currentTarget: { value: string } };

interface Props {
  value: string | number;
  onChange?: (event: Change) => void;
  /** The same <option> and <optgroup> elements a native <select> takes. */
  children: ReactNode;
  id?: string;
  className?: string;
  disabled?: boolean;
  title?: string;
  "aria-label"?: string;
  "data-testid"?: string;
  onMouseDown?: (event: MouseEvent) => void;
  onClick?: (event: MouseEvent) => void;
}

interface Option {
  value: string;
  label: ReactNode;
  text: string;
  disabled: boolean;
  group?: string;
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  return Array.isArray(node) ? node.map(textOf).join("") : "";
}

function readOptions(children: ReactNode, group?: string): Option[] {
  const found: Option[] = [];
  Children.forEach(children, (child) => {
    if (!isValidElement<{ value?: string | number; label?: string; disabled?: boolean; children?: ReactNode }>(child)) return;
    if (child.type === Fragment) found.push(...readOptions(child.props.children, group));
    else if (child.type === "optgroup") found.push(...readOptions(child.props.children, child.props.label));
    else if (child.type === "option") {
      const text = textOf(child.props.children);
      found.push({ value: String(child.props.value ?? text), label: child.props.children, text, disabled: Boolean(child.props.disabled), group });
    }
  });
  return found;
}

/**
 * A drop-down drawn by the app in the app's colours. The system's own list ignores
 * the theme, which stands out most on Linux. It is used like a <select>.
 */
export function AppSelect({ value, onChange, children, className, disabled, onMouseDown, onClick, ...rest }: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const options = readOptions(children);
  const current = options.find((option) => option.value === String(value));

  const close = (refocus = false) => {
    setOpen(false);
    if (refocus) trigger.current?.focus({ preventScroll: true });
  };

  // The list sits in the top layer, so panels and dialogs can neither clip nor cover it.
  useLayoutEffect(() => {
    const box = list.current;
    if (!open || !box || !trigger.current) return;
    box.showPopover?.();
    const anchor = trigger.current.getBoundingClientRect();
    box.style.minWidth = `${anchor.width}px`;
    const below = window.innerHeight - anchor.bottom - 12;
    const above = anchor.top - 12;
    const upward = box.scrollHeight > below && above > below;
    box.style.maxHeight = `${Math.max(120, Math.min(360, upward ? above : below))}px`;
    box.style.top = upward ? `${Math.max(8, anchor.top - box.offsetHeight - 4)}px` : `${anchor.bottom + 4}px`;
    box.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - box.offsetWidth - 8))}px`;
    (box.querySelector<HTMLButtonElement>('[aria-selected="true"]') ?? box.querySelector<HTMLButtonElement>('[role="option"]:not(:disabled)'))?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const inside = (node: EventTarget | null) =>
      node instanceof Node && (list.current?.contains(node) || trigger.current?.contains(node));
    const away = (event: Event) => {
      if (!inside(event.target)) setOpen(false);
    };
    const moved = () => setOpen(false);
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("scroll", away, true);
    window.addEventListener("resize", moved);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", moved);
    };
  }, [open]);

  const choose = (next: string) => {
    close(true);
    if (next !== String(value)) onChange?.({ target: { value: next }, currentTarget: { value: next } });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        event.stopPropagation();
        setOpen(true);
      }
      return;
    }
    // While the list is open its keys belong to it, not to the page behind.
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      close(true);
      return;
    }
    if (event.key === "Tab") {
      close();
      return;
    }
    const items = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? []);
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLButtonElement | undefined;
    if (event.key === "ArrowDown") next = items[(at + 1) % items.length];
    else if (event.key === "ArrowUp") next = items[(at + items.length - 1) % items.length];
    else if (event.key === "Home") next = items[0];
    else if (event.key === "End") next = items[items.length - 1];
    else if (event.key.length === 1 && event.key !== " ") {
      const letter = event.key.toLocaleLowerCase();
      next = [...items.slice(at + 1), ...items.slice(0, at + 1)].find((item) => item.textContent?.trim().toLocaleLowerCase().startsWith(letter));
    }
    if (next) {
      event.preventDefault();
      next.focus();
    }
  };

  return (
    <span className="app-select" onKeyDown={onKeyDown}>
      <button
        {...rest}
        ref={trigger}
        type="button"
        role="combobox"
        className={className ? `app-select-trigger ${className}` : "app-select-trigger"}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        data-value={String(value)}
        disabled={disabled}
        onMouseDown={onMouseDown}
        onClick={(event) => {
          onClick?.(event);
          setOpen((was) => !was);
        }}
      >
        <span className="app-select-value">{current?.label}</span>
        <ChevronDown className="app-select-caret" size={12} aria-hidden="true" />
      </button>
      {open && (
        <div className="app-select-list" ref={list} id={listId} role="listbox" popover="manual"
          onClick={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()}>
          {options.map((option, index) => (
            <Fragment key={option.value || `empty-${index}`}>
              {option.group && option.group !== options[index - 1]?.group && (
                <span className="app-select-group" role="presentation">{option.group}</span>
              )}
              <button type="button" role="option" tabIndex={-1} aria-selected={option.value === String(value)}
                data-value={option.value} disabled={option.disabled} onClick={() => choose(option.value)}>
                <span>{option.label}</span>
                {option.value === String(value) && <Check size={13} aria-hidden="true" />}
              </button>
            </Fragment>
          ))}
        </div>
      )}
    </span>
  );
}
