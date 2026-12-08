import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "../styles/popup-menu.css";

export interface MenuItem {
  label: string;
  icon: ReactNode;
  danger?: boolean;
  /** Items that share a section sit together, under a thin divider. */
  section?: string;
  /** A keyboard shortcut shown on the right, for reference. */
  shortcut?: string;
  disabled?: boolean;
  testId: string;
  onSelect: () => void;
}

interface Props {
  /** Where the person right-clicked, in window coordinates. */
  at: { x: number; y: number };
  /** The element to draw inside, so colours apply and open dialogs stay underneath. */
  host: Element;
  label: string;
  items: MenuItem[];
  onClose: () => void;
}

/** The menu that opens on a right-click, the Menu key, or Shift and F10. */
export function PopupMenu({ at, host, label, items, onClose }: Props) {
  const menu = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  // Open at the pointer, pulled inside the window, with the first choice ready.
  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    const came = document.activeElement as HTMLElement | null;
    const { width, height } = element.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - width - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(at.y, window.innerHeight - height - 8))}px`;
    element.querySelector("button")?.focus();
    return () => { if (element.contains(document.activeElement)) came?.focus(); };
  }, [at.x, at.y]);

  useEffect(() => {
    const away = (event: Event) => { if (!menu.current?.contains(event.target as Node)) close.current(); };
    const gone = () => close.current();
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("wheel", away, true);
    window.addEventListener("blur", gone);
    window.addEventListener("resize", gone);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("wheel", away, true);
      window.removeEventListener("blur", gone);
      window.removeEventListener("resize", gone);
    };
  }, []);

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = Array.from(menu.current?.querySelectorAll("button") ?? []);
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[event.key as "ArrowDown"];
    if (to !== undefined) buttons[(to + buttons.length) % buttons.length]?.focus();
    else if (event.key === "Escape" || event.key === "Tab") close.current();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return createPortal(
    <div ref={menu} className="popup-menu" role="menu" aria-label={label} onKeyDown={keys} onContextMenu={(event) => event.preventDefault()} data-testid="popup-menu">
      {items.map((item, index) => {
        const opensSection = index > 0 && item.section !== items[index - 1].section;
        return [
          opensSection ? <div key={`${item.testId}-rule`} className="popup-menu-rule" role="separator" /> : null,
          <button
            key={item.testId}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className={item.danger ? "is-danger" : undefined}
            data-testid={item.testId}
            onClick={() => { close.current(); item.onSelect(); }}
          >
            {item.icon}
            <span className="popup-menu-label">{item.label}</span>
            {item.shortcut ? <kbd className="popup-menu-shortcut">{item.shortcut}</kbd> : null}
          </button>,
        ];
      })}
    </div>,
    host,
  );
}
