import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  House,
  LayoutGrid,
  NotebookPen,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { MODS } from "../mods/registry";
import { listenForNavigation, navigate, publishDestination, useDestination, type Destination } from "./navigation";

const pages: Record<string, readonly [string, LucideIcon]> = {
  spaces: ["Home", House],
  notes: ["Notes", NotebookPen],
  ...Object.fromEntries(MODS.map(m => [m.id, [m.name, m.icon] as const])),
  settings: ["Settings", Settings],
};
const detached = new URLSearchParams(location.search).has("item");

export function MainNavigation() {
  const { current, rooms, canOpenNotes } = useDestination();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const nav = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const other: Destination[] = [...rooms.filter((r) => r !== "spaces"), "settings"];
  useEffect(listenForNavigation, []);
  useEffect(() => {
    const goHome = (e: KeyboardEvent) => {
      if (e.key === "Home" && e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.repeat) {
        e.preventDefault();
        e.stopImmediatePropagation();
        go("spaces");
      }
    };
    window.addEventListener("keydown", goHome, true);
    return () => window.removeEventListener("keydown", goHome, true);
  }, []);
  useEffect(() => {
    if (!detached) return;
    const update = () => publishDestination("spaces", true);
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, []);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!nav.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }
    };
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  function go(to: Destination) {
    setOpen(false);
    setError("");
    void navigate(to).catch((err) => setError(err instanceof Error ? err.message : "Couldn’t open this page."));
  }
  function link(id: Destination, menu = false) {
    const [label, Icon] = pages[id];
    const active = !detached && current === id;
    const title = id === "spaces" ? "Home · All spaces (Alt+Home)" : label;
    const disabled = id === "notes" && !canOpenNotes;
    return (
      <button
        key={id}
        className={"nav-dest nav-" + id}
        aria-current={active ? "page" : undefined}
        title={
          disabled
            ? "Create a space to start taking notes"
            : detached
              ? "Open " + label + " in the main window"
              : title
        }
        aria-label={label}
        data-testid={(menu ? "menu-" : "nav-") + id}
        disabled={disabled}
        onClick={() => go(id)}
      >
        <Icon size={15} strokeWidth={1.8} />
        <span>{label}</span>
        {active && menu && <Check size={14} />}
      </button>
    );
  }
  return (
    <nav
      className="main-nav"
      aria-label="Main navigation"
      ref={nav}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      {link("spaces")}
      {link("notes")}
      <div className="nav-direct">{other.map((id) => link(id))}</div>
      <button
        className="nav-more"
        data-testid="nav-rooms"
        ref={trigger}
        aria-haspopup="true"
        aria-expanded={open}
        aria-label="Rooms"
        title="Rooms and settings"
        data-active={(!detached && other.includes(current)) || undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <LayoutGrid size={15} />
        <span>Rooms</span>
        <ChevronDown size={12} />
      </button>
      {open && (
        <div
          className="nav-list"
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            const links = Array.from(e.currentTarget.querySelectorAll("button"));
            const n = links.indexOf(document.activeElement as HTMLButtonElement);
            links[(n + (e.key === "ArrowDown" ? 1 : -1) + links.length) % links.length]?.focus();
            e.preventDefault();
          }}
        >
          {other.map((id) => link(id, true))}
        </div>
      )}
      {error && (
        <button className="nav-error" role="alert" onClick={() => setError("")}>
          {error}
        </button>
      )}
    </nav>
  );
}
