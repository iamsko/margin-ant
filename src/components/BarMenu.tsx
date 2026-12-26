// The menus above a note: one button per kind of tool, each opening a small panel under itself.
// While one is open, pointing at the next one moves straight over, as in a menu bar.
// The panel is drawn at the end of the page, so a narrow or scrolling toolbar never crops it.
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";
import { placeMenu } from "../lib/placeMenu";
import "../styles/bar-menu.css";

interface Bar { open: string | null; instant: boolean; show: (id: string | null, instant?: boolean) => void }
const BarContext = createContext<Bar>({ open: null, instant: false, show: () => {} });

/** Holds the menus of one note, so only one is open at a time. */
export function MenuBar({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ open: string | null; instant: boolean }>({ open: null, instant: false });
  const show = useCallback((open: string | null, instant = false) => setState({ open, instant }), []);
  const bar = useMemo(() => ({ ...state, show }), [state, show]);
  return <BarContext.Provider value={bar}>{children}</BarContext.Provider>;
}

/** Buttons that act on the note must not take the cursor out of it. */
const stay = (event: MouseEvent) => { if (!(event.target as Element).closest("input")) event.preventDefault(); };

interface MenuProps {
  id: string;
  label: ReactNode;
  /** Said by screen readers, and shown on hover. */
  name: string;
  icon: ReactNode;
  /** Something in this menu is in use where the cursor is. */
  active?: boolean;
  className?: string;
  width?: number;
  children: (close: () => void) => ReactNode;
}

export function BarMenu({ id, label, name, icon, active, className, width = 224, children }: MenuProps) {
  const { open, instant, show } = useContext(BarContext);
  const shown = open === id;
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const byKey = useRef(false);
  const panelId = useId();
  const close = useCallback(() => show(null), [show]);

  // Under its button, inside the window, growing out of the button.
  useLayoutEffect(() => {
    if (!shown) return;
    const place = () => {
      const button = trigger.current, box = panel.current;
      if (!button || !box) return;
      const spot = placeMenu(button.getBoundingClientRect(), { width: box.offsetWidth, height: box.scrollHeight }, { width: innerWidth, height: innerHeight });
      box.style.left = `${spot.left}px`;
      box.style.top = `${spot.top}px`;
      box.style.maxHeight = `${spot.maxHeight}px`;
      box.style.transformOrigin = `${spot.origin}px 0`;
    };
    place();
    const changed = new ResizeObserver(place);
    changed.observe(panel.current!);
    if (byKey.current) panel.current?.querySelector<HTMLElement>("button:not(:disabled), input")?.focus();
    byKey.current = false;
    return () => changed.disconnect();
  }, [shown]);

  useEffect(() => {
    if (!shown) return;
    const inside = (t: EventTarget | null) => panel.current?.contains(t as Node) || trigger.current?.closest("[data-menu-bar]")?.contains(t as Node);
    const away = (event: Event) => { if (!inside(event.target)) close(); };
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      const had = panel.current?.contains(document.activeElement);
      close();
      if (had) trigger.current?.focus();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("wheel", away, { capture: true, passive: true });
    window.addEventListener("keydown", key, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("wheel", away, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("resize", close);
    };
  }, [shown, close]);

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if ((event.target as Element).tagName === "INPUT" && !["ArrowDown", "ArrowUp"].includes(event.key)) return;
    const items = Array.from(panel.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const step = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key as "Home"];
    if (step !== undefined) items[(step + items.length) % items.length]?.focus();
    else if (event.key === "Tab") close();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <>
      <button ref={trigger} type="button" className={`bar-menu${active ? " is-active" : ""}${className ? ` ${className}` : ""}`} title={shown ? undefined : name} aria-label={name}
        aria-haspopup="menu" aria-expanded={shown} aria-controls={shown ? panelId : undefined} data-testid={`menu-${id}`}
        onMouseDown={stay}
        onClick={(event) => { byKey.current = event.detail === 0; show(shown ? null : id); }}
        onKeyDown={(event) => { if (event.key === "ArrowDown" && !shown) { event.preventDefault(); byKey.current = true; show(id); } }}
        onPointerEnter={(event) => { if (event.pointerType === "mouse" && open && !shown) show(id, true); }}>
        {icon}<span className="bar-menu-label">{label}</span><ChevronDown className="bar-menu-caret" size={12} aria-hidden="true" />
      </button>
      {shown ? createPortal(
        <div ref={panel} id={panelId} className="bar-panel" role="menu" aria-label={name} style={{ width }} data-instant={instant || undefined} data-testid={`panel-${id}`} onKeyDown={keys} onMouseDown={stay}>
          {children(close)}
        </div>, document.body) : null}
    </>
  );
}

interface ItemProps {
  icon?: ReactNode;
  children: ReactNode;
  /** A shortcut or a short note, on the right. */
  hint?: ReactNode;
  /** On or off. Leave it out for something that just happens. */
  on?: boolean;
  danger?: boolean;
  disabled?: boolean;
  testId?: string;
  onSelect: () => void;
}

export function BarItem({ icon, children, hint, on, danger, disabled, testId, onSelect }: ItemProps) {
  return (
    <button type="button" className={`bar-item${danger ? " is-danger" : ""}`} role={on === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={on} disabled={disabled} data-testid={testId} onClick={onSelect}>
      <span className="bar-item-icon" aria-hidden="true">{icon}</span>
      <span className="bar-item-label">{children}</span>
      {hint ? <span className="bar-item-hint">{hint}</span> : null}
    </button>
  );
}

export const BarRule = () => <div className="bar-rule" role="separator" />;
