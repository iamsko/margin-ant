import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  AppWindow,
  ArrowDownLeft,
  ChevronDown,
  Check,
  Copy,
  LayoutPanelLeft,
  Maximize,
  Minimize,
  Minus,
  Plus,
  Square,
  X,
} from "lucide-react";
import {
  activate,
  activeId,
  addWindow,
  applyPreset,
  EMPTY_DESK,
  freeLayout,
  MAIN,
  MAX_WINDOWS,
  maximize,
  needsTabs,
  PRESETS,
  presetTiles,
  type Choice,
  type Preset,
} from "../windows/desk";
import { changeDesk, getDesk, useDesk } from "../windows/deskStore";
import { useWindowTitle, WindowIcon } from "../windows/WindowPicker";
import { flushEditors } from "../lib/windowCloseSave";
import { MainNavigation } from "../windows/MainNavigation";
import type { useDeskDrag } from "../windows/useDeskDrag";
import "../styles/window-chrome.css";

const CAN_SPLIT = !new URLSearchParams(location.search).has("item");
const newWindow = () => changeDesk((d) => addWindow(d));

export type TabMenu = { id: string; left: number } | null;
type TabControls = {
  begin: ReturnType<typeof useDeskDrag>["begin"];
  menu: TabMenu;
  setMenu: (menu: TabMenu) => void;
};
function WindowTab({
  id,
  choice,
  current,
  tabs,
}: {
  id: string;
  choice: Choice;
  current: boolean;
  tabs?: TabControls;
}) {
  const name = useWindowTitle(choice);
  const label = id === MAIN ? "Main" : name;
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (current) ref.current?.parentElement?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current]);
  const options = () => {
    if (!tabs || id === MAIN) return;
    if (tabs.menu?.id === id) {
      tabs.setMenu(null);
      return;
    }
    changeDesk((d) => activate(d, id));
    tabs.setMenu({ id, left: Math.min(window.innerWidth - 222, ref.current?.getBoundingClientRect().left ?? 6) });
  };
  return (
    <div
      className="win-tab-pair"
      data-current={current || undefined}
      onContextMenu={(e) => {
        if (id !== MAIN) {
          e.preventDefault();
          options();
        }
      }}
    >
      <button
        ref={ref}
        type="button"
        className="win-tab"
        aria-label={label}
        aria-pressed={current}
        title={id === MAIN ? "Main window" : label + " · Drag to move or snap"}
        onPointerDown={(e) => {
          if (id !== MAIN) tabs?.begin(e, { id, grip: "move" });
        }}
        onClick={(e) => {
          if (e.detail === 2) {
            changeDesk((d) => maximize(d, id));
            return;
          }
          changeDesk((d) => {
            if (id === MAIN && !d.layout && !d.zoom && !document.querySelector(".split[data-compact]"))
              return maximize(d, id);
            if (current && d.zoom) return maximize(d, id);
            return activate(d, id);
          });
        }}
      >
        <WindowIcon choice={choice} size={14} />
        <span>{label}</span>
      </button>
      {id !== MAIN && (
        <button
          className="win-tab-menu"
          data-window-menu={id}
          aria-label={label + " window options"}
          title={label + " window options"}
          aria-expanded={tabs?.menu?.id === id}
          onClick={options}
        >
          <ChevronDown size={13} />
        </button>
      )}
    </div>
  );
}

function SnapMenu({ onDone }: { onDone: () => void }) {
  const desk = useDesk();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = activeId(desk);
  const name = useWindowTitle(desk.wins.find((w) => w.id === current)?.choice ?? null);
  const [hover, setHover] = useState<Preset | null>(null);
  const size = { width: window.innerWidth, height: window.innerHeight - 36 };
  const compact = !!hover && needsTabs(hover, size);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, []);
  async function closeAll() {
    if (document.querySelector(".desk-win .cal-card[data-dirty]")) {
      setError("Save or close the calendar event before closing its pane.");
      return;
    }
    setBusy(true);
    const ok = await flushEditors();
    setBusy(false);
    if (!ok) {
      setError("Couldn’t save all changes. Your windows are still open.");
      return;
    }
    if (getDesk() !== desk) return;
    changeDesk(() => EMPTY_DESK);
    onDone();
  }
  return (
    <div
      className="win-snap"
      style={
        {
          "--layout-left": (document.querySelector(".win-layouts")?.getBoundingClientRect().left ?? 7) + "px",
        } as React.CSSProperties
      }
      role="dialog"
      aria-label="Window layouts"
      ref={ref}
      onKeyDown={(e) => {
        if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Tab"].includes(e.key)) return;
        const buttons = Array.from(ref.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const delta =
          e.key === "Tab"
            ? e.shiftKey
              ? -1
              : 1
            : e.key === "ArrowRight"
              ? 1
              : e.key === "ArrowLeft"
                ? -1
                : e.key === "ArrowDown"
                  ? 4
                  : -4;
        buttons[(index + delta + buttons.length) % buttons.length]?.focus();
        e.preventDefault();
      }}
    >
      <div className="win-snap-heading">
        <strong>Window layouts</strong>
        <button
          className="win-new"
          disabled={desk.wins.length >= MAX_WINDOWS || busy}
          data-testid="win-snap-new"
          onClick={() => {
            newWindow();
            onDone();
          }}
        >
          <Plus size={15} /> New window
        </button>
      </div>
      <div className="win-snap-row" onMouseLeave={() => setHover(null)}>
        {PRESETS.map(({ id, label }) => {
          const selected = desk.layout?.preset === id;
          return (
            <div
              className="win-option"
              key={id}
              data-selected={selected || undefined}
              onMouseEnter={() => setHover(id)}
            >
              <div className="win-shape" aria-label={label} role="group" data-testid={"win-snap-" + id}>
                {presetTiles(id).map((r, i) => (
                  <button
                    key={i}
                    type="button"
                    disabled={busy}
                    style={{
                      left: r.x * 100 + "%",
                      top: r.y * 100 + "%",
                      width: r.w * 100 + "%",
                      height: r.h * 100 + "%",
                    }}
                    title={label + " · Place " + (current === MAIN ? "Main" : name) + " here"}
                    aria-label={label + ", position " + (i + 1)}
                    aria-pressed={selected && desk.layout?.order[i] === current}
                    onFocus={() => setHover(id)}
                    onClick={() => {
                      changeDesk((d) => applyPreset(d, id, i));
                      onDone();
                    }}
                  />
                ))}
              </div>
              <button
                type="button"
                className="win-layout-label"
                disabled={busy}
                aria-pressed={selected}
                onFocus={() => setHover(id)}
                onClick={() => {
                  changeDesk((d) => applyPreset(d, id));
                  onDone();
                }}
              >
                {label}
              </button>
            </div>
          );
        })}
      </div>
      <p className="win-tip">
        {compact ? (
          "This layout uses tabs until there’s room for all panes."
        ) : (
          <>
            Select a spot for <strong>{current === MAIN ? "Main" : name}</strong> or choose a layout by name.
          </>
        )}
      </p>
      {!!desk.wins.length && (
        <div className="win-snap-footer">
          <button
            data-testid="win-snap-free"
            aria-pressed={!desk.layout}
            disabled={busy}
            onClick={() => {
              changeDesk(freeLayout);
              onDone();
            }}
          >
            <AppWindow size={15} />
            Floating windows{!desk.layout && <Check size={13} />}
          </button>
          <button disabled={busy} onClick={() => void closeAll()} title="Save and close all extra windows">
            Close all panes
          </button>
        </div>
      )}
      {error && (
        <p className="desk-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

export function WindowChrome({ tabs }: { tabs?: TabControls }) {
  const [win] = useState(() => getCurrentWindow());
  const desk = useDesk();
  const [maxed, setMaxed] = useState(false);
  const [full, setFull] = useState(false);
  const [snap, setSnap] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const wasMaxed = useRef(false);
  const zoom = desk.zoom;
  const closeMenu = () => {
    setSnap(false);
    trigger.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    const cls = CAN_SPLIT ? "has-window-chrome" : "has-item-chrome";
    document.documentElement.classList.add(cls);
    return () => document.documentElement.classList.remove(cls);
  }, []);
  useEffect(() => {
    if (!snap) return;
    const away = (e: PointerEvent) => {
      if (!(e.target as Element)?.closest(".win-snap, [data-testid='win-layouts']")) setSnap(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [snap]);
  const toggleFull = useCallback(async () => {
    const next = !(await win.isFullscreen());
    if (next) {
      wasMaxed.current = await win.isMaximized();
      if (wasMaxed.current) await win.unmaximize();
    }
    await win.setFullscreen(next);
    if (!next && wasMaxed.current) {
      wasMaxed.current = false;
      await win.maximize();
    }
    setFull(next);
  }, [win]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        CAN_SPLIT &&
        ((e.ctrlKey && e.altKey && !e.shiftKey && e.key.toLowerCase() === "w") ||
          (e.metaKey && e.shiftKey && !e.ctrlKey && !e.altKey && e.key.toLowerCase() === "c"))
      ) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) setSnap((v) => !v);
        return;
      }
      if (e.key === "Escape" && document.querySelector(".win-snap")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeMenu();
        return;
      }
      if (e.key === "F11" && !e.repeat) {
        e.preventDefault();
        e.stopImmediatePropagation();
        void toggleFull();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [toggleFull]);
  useEffect(() => {
    let live = true;
    const read = () => {
      void win
        .isMaximized()
        .then((v) => {
          if (live) setMaxed(v);
        })
        .catch(() => undefined);
      void win
        .isFullscreen()
        .then((v) => {
          if (live) setFull(v);
        })
        .catch(() => undefined);
    };
    read();
    const off = win.onResized(read);
    return () => {
      live = false;
      void off.then((f) => f()).catch(() => undefined);
    };
  }, [win]);
  return (
    <>
      <div className="win-caption">
        <MainNavigation />
        {CAN_SPLIT && (
          <>
            <button
              type="button"
              className="win-layouts"
              ref={trigger}
              aria-label="Window layouts"
              aria-expanded={snap}
              aria-haspopup="dialog"
              title="Window layouts (Ctrl+Alt+W)"
              onClick={() => setSnap(!snap)}
              data-testid="win-layouts"
            >
              <LayoutPanelLeft size={16} />
              <span>Layouts</span>
            </button>
            <button
              className="win-add"
              title="New floating window"
              aria-label="New floating window"
              disabled={desk.wins.length >= MAX_WINDOWS}
              onClick={newWindow}
            >
              <Plus size={16} />
            </button>
            {!!desk.wins.length && (
              <div
                className="win-tabs"
                role="group"
                aria-label="Open windows"
                onWheel={(e) => {
                  if (!e.ctrlKey) e.currentTarget.scrollLeft += e.deltaY;
                }}
              >
                <WindowTab id={MAIN} choice={null} current={activeId(desk) === MAIN} />
                {desk.wins.map((w) => (
                  <WindowTab key={w.id} id={w.id} choice={w.choice} current={activeId(desk) === w.id} tabs={tabs} />
                ))}
              </div>
            )}
            {zoom && (
              <button
                className="win-restore"
                title="Restore layout"
                aria-label="Restore layout"
                onClick={() => changeDesk((d) => maximize(d, zoom))}
              >
                <ArrowDownLeft size={15} />
                <span>Restore layout</span>
              </button>
            )}
          </>
        )}
        <div className="win-drag" data-tauri-drag-region onDoubleClick={() => void win.toggleMaximize()} />
        <div id="document-actions" />
        <div className="win-buttons" role="group" aria-label="Window">
          <button
            type="button"
            aria-label={full ? "Leave full screen" : "Full screen"}
            title="Full screen (F11)"
            onClick={() => void toggleFull()}
            data-testid="win-fullscreen"
          >
            {full ? <Minimize size={14} /> : <Maximize size={14} />}
          </button>
          <button type="button" aria-label="Minimise" title="Minimise" onClick={() => void win.minimize()}>
            <Minus size={14} />
          </button>
          <button
            type="button"
            aria-label={maxed ? "Restore" : "Maximise"}
            title={maxed ? "Restore" : "Maximise"}
            onClick={() => void win.toggleMaximize()}
          >
            {maxed ? <Copy size={12} /> : <Square size={12} />}
          </button>
          <button
            type="button"
            className="is-close"
            aria-label="Close"
            title="Close"
            onClick={() => void win.close()}
          >
            <X size={15} />
          </button>
        </div>
      </div>
      {snap && <SnapMenu onDone={closeMenu} />}
    </>
  );
}
