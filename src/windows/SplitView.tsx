import {
  Component,
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { AppWindow, ChevronDown, ExternalLink, GripHorizontal, Maximize2, Minimize2, X } from "lucide-react";
import { isTauri } from "@tauri-apps/api/core";
import { createPortal } from "react-dom";
import { WindowChrome, type TabMenu } from "../components/WindowChrome";
import type { LibraryRoom } from "../components/LibraryRoomSwitch";
import { flushEditors } from "../lib/windowCloseSave";
import { BookWindow, NoteWindow, RoomWindow } from "./ItemWindow";
import { openItemWindow } from "./itemWindows";
import {
  activate,
  activeId,
  closeWindow,
  defaults,
  displayDesk,
  dividers,
  floatWindow,
  MAIN,
  maximize,
  raise,
  resizeDivider,
  setChoice,
  type Choice,
  type Grip,
  type Rect,
} from "./desk";
import { changeDesk, getDesk, useDesk } from "./deskStore";
import { PaneId } from "./paneScope";
import { useDeskDrag } from "./useDeskDrag";
import { keyOf, refreshItems, useWindowTitle, WindowIcon, WindowPicker } from "./WindowPicker";
import "../styles/split-view.css";

const GRIPS: Exclude<Grip, "move">[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
const pct = (x: number) => x * 100 + "%";
function place(r: Rect | null): CSSProperties {
  if (!r) return { visibility: "hidden", inset: 0, pointerEvents: "none" };
  return { left: pct(r.x), top: pct(r.y), right: pct(1 - r.x - r.w), bottom: pct(1 - r.y - r.h) };
}
class Guard extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  render() {
    return this.state.broken ? (
      <div className="desk-problem" role="alert">
        <p>This window couldn’t load. You can retry or choose another item above.</p>
        <button onClick={() => this.setState({ broken: false })}>Retry</button>
      </div>
    ) : (
      this.props.children
    );
  }
}

type PaneProps = {
  id: string;
  choice: Choice;
  tiled: boolean;
  zoom: boolean;
  compact: boolean;
  hidden: boolean;
  menu: TabMenu;
  dismiss: () => void;
  begin: ReturnType<typeof useDeskDrag>["begin"];
};

// Keep the room mounted and independent of pointer updates, including during minimize/restore.
const Content = memo(function Content({ id, choice }: { id: string; choice: NonNullable<Choice> }) {
  if (choice.kind === "room") return <RoomWindow room={choice.id as LibraryRoom} />;
  if (choice.kind === "book")
    return <BookWindow id={choice.id} onClose={() => changeDesk((d) => closeWindow(d, id))} />;
  return <NoteWindow id={choice.id} />;
});

function Pane({ id, choice, tiled, zoom, compact, hidden, begin, menu, dismiss }: PaneProps) {
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = useWindowTitle(choice);
  const canDrag = !compact;
  const toggle = () => changeDesk((d) => maximize(d, id));
  const start: React.ComponentProps<"header">["onPointerDown"] = (e) => {
    if (canDrag) begin(e, { id, grip: "move" });
  };
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (hidden) setPicking(false);
  }, [hidden]);
  useEffect(() => {
    if (!picking) return;
    const outside = (e: PointerEvent) => {
      if (!(e.target as Element).closest("[data-pane='" + id + "']")) setPicking(false);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [id, picking]);

  async function afterSave(action: () => void | Promise<void>) {
    if (busy) return;
    if (document.querySelector("[data-pane='" + id + "'] .cal-card[data-dirty]")) {
      setError("Save or close the calendar event before leaving.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (choice && !(await flushEditors(false, id))) {
        setError("Changes couldn’t be saved. This window stayed open. Please try again.");
        return;
      }
      await action();
    } finally {
      setBusy(false);
    }
  }
  function pick(next: Choice) {
    setPicking(false);
    if (keyOf(next) === keyOf(choice)) return;
    const existing = getDesk().wins.find((w) => w.id !== id && keyOf(w.choice) === keyOf(next));
    if (existing) {
      // Jump to an existing editor instead of creating two independent writers for the same item.
      changeDesk((d) => activate(!choice && !tiled ? closeWindow(d, id) : d, existing.id));
      return;
    }
    void afterSave(() => changeDesk((d) => setChoice(d, id, next)));
  }
  function popOut() {
    if (!choice) return;
    void afterSave(async () => {
      if (await openItemWindow(choice.kind, choice.id, title)) changeDesk((d) => closeWindow(d, id));
      else setError("Couldn’t open a separate window. Try again.");
    });
  }
  const close = () => void afterSave(() => changeDesk((d) => closeWindow(d, id)));
  return (
    <PaneId.Provider value={id}>
      {menu &&
        createPortal(
          <div
            className="pane-menu"
            style={{ left: menu.left }}
            role="group"
            aria-label={title + " options"}
            onClick={dismiss}
          >
            {choice && (
              <button disabled={busy} onClick={() => setPicking(true)}>
                <ChevronDown size={15} />
                Switch content
              </button>
            )}
            <button onClick={toggle}>
              {zoom ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
              {zoom ? "Restore size" : "Maximize pane"}
            </button>
            {tiled && (
              <button onClick={() => changeDesk((d) => floatWindow(d, id))}>
                <AppWindow size={15} />
                Float this window
              </button>
            )}
            {choice && (
              <button disabled={busy} onClick={popOut}>
                <ExternalLink size={15} />
                Move to a separate window
              </button>
            )}
            <button disabled={busy} onClick={close}>
              <X size={15} />
              Close this window
            </button>
          </div>,
          document.body,
        )}
      <div className="desk-frame">
        {!tiled && !zoom && !compact && (
          <header
            className="desk-title"
            data-drag={canDrag || undefined}
            onPointerDown={start}
            onDoubleClick={(e) => {
              if (canDrag && !(e.target as Element).closest("button")) toggle();
            }}
          >
            {choice ? (
              <button
                className="desk-switch"
                ref={trigger}
                aria-label={"Switch from " + title}
                title={title}
                data-testid="desk-pick"
                aria-expanded={picking}
                disabled={busy}
                onClick={() => setPicking((v) => !v)}
              >
                <WindowIcon choice={choice} />
                <span>{title}</span>
                <ChevronDown size={13} />
              </button>
            ) : (
              <span className="desk-placeholder">
                <AppWindow size={15} />
                New window
              </span>
            )}
            <span className="desk-title-fill">{canDrag && <GripHorizontal size={15} aria-hidden="true" />}</span>
            {choice && isTauri() && (
              <button
                className="desk-btn"
                disabled={busy}
                aria-label="Move to a separate window"
                title="Move to a separate window"
                onClick={popOut}
              >
                <ExternalLink size={14} />
              </button>
            )}
            {(!compact || zoom) && (
              <button
                className="desk-btn"
                aria-label={zoom ? "Restore size" : "Maximize pane"}
                title={zoom ? "Restore size" : "Maximize pane"}
                onClick={toggle}
              >
                {zoom ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            )}
            <button
              className="desk-btn is-close"
              aria-label="Close this window"
              title="Close this window"
              disabled={busy}
              onClick={close}
            >
              <X size={16} />
            </button>
          </header>
        )}
        {error && (
          <div role="alert" className="desk-error">
            {error}
            <button className="desk-btn" aria-label="Dismiss" onClick={() => setError("")}>
              <X size={14} />
            </button>
          </div>
        )}
        <div className="split-body" aria-busy={busy}>
          {choice && (
            <div className="desk-content" inert={picking || busy}>
              <Guard key={keyOf(choice)}>
                <Content id={id} choice={choice} />
              </Guard>
            </div>
          )}
          {(!choice || picking) && !hidden && (
            <WindowPicker
              choice={choice}
              pick={pick}
              cancel={() => {
                setPicking(false);
                trigger.current?.focus();
              }}
            />
          )}
        </div>
      </div>
    </PaneId.Provider>
  );
}

export function SplitView({ children }: { children: ReactNode }) {
  const saved = useDesk();
  const area = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight });
  const { preview, begin } = useDeskDrag(area);
  const [menu, setMenu] = useState<TabMenu>(null);
  useLayoutEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const away = (e: PointerEvent) => {
      if (!(e.target as Element)?.closest(".pane-menu, .win-tab-menu")) close();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        close();
        document.querySelector<HTMLButtonElement>("[data-window-menu='" + menu.id + "']")?.focus();
      }
    };
    const popup = document.querySelector(".pane-menu");
    popup?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", key, true);
    };
  }, [menu]);
  const desk = preview?.desk ?? saved;
  const has = desk.wins.length > 0;
  const { layout, rect, compact, solo } = displayDesk(desk, size);
  const main = rect(MAIN);
  const current = activeId(desk);
  useLayoutEffect(() => {
    const el = area.current!;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("is-split", has);
    return () => document.documentElement.classList.remove("is-split");
  }, [has]);
  useEffect(() => {
    if (has) void refreshItems();
  }, [has]);
  const focus = (id: string) => {
    if (activeId(getDesk()) !== id) changeDesk((d) => raise(d, id));
  };
  return (
    <>
      <div
        className="split"
        ref={area}
        data-tiled={has || undefined}
        data-compact={compact || undefined}
        data-layout={layout?.preset}
      >
        <div
          className="split-pane split-main"
          style={place(main)}
          inert={!main}
          data-pane={MAIN}
          data-current={current === MAIN || undefined}
          data-docked={!!layout || undefined}
          onPointerDownCapture={() => focus(MAIN)}
          onFocusCapture={() => focus(MAIN)}
        >
          {children}
        </div>
        {desk.wins.map((w) => {
          const moving = preview?.moving === w.id;
          const r = moving ? preview.rect! : rect(w.id);
          const tiled = !!layout?.order.includes(w.id);
          return (
            <section
              key={w.id}
              className="desk-win"
              data-pane={w.id}
              data-current={current === w.id || undefined}
              data-docked={(tiled && !moving) || undefined}
              data-solo={(solo === w.id && !moving) || undefined}
              data-moving={moving || undefined}
              inert={!r}
              aria-label={w.choice ? "Window" : "Empty window"}
              style={{ ...place(r), zIndex: moving ? 60 : tiled ? 2 : 12 + w.z }}
              onPointerDownCapture={() => focus(w.id)}
              onFocusCapture={() => focus(w.id)}
            >
              <Pane
                id={w.id}
                choice={w.choice}
                tiled={tiled}
                zoom={desk.zoom === w.id}
                compact={compact}
                hidden={!r}
                menu={menu?.id === w.id ? menu : null}
                dismiss={() => setMenu(null)}
                begin={begin}
              />
              {!tiled &&
                !solo &&
                GRIPS.map((g) => (
                  <i
                    key={g}
                    className={"desk-grip is-" + g}
                    onPointerDown={(e) => begin(e, { id: w.id, grip: g })}
                    aria-hidden="true"
                  />
                ))}
            </section>
          );
        })}
        {layout &&
          dividers(layout.preset, layout.cuts, size).map((g) => {
            const horizontal = g.axis === "y",
              value = layout.cuts[g.axis];
            const move = (n: number) => changeDesk((d) => resizeDivider(d, size, g.axis, n));
            const reset = () => move(defaults(layout.preset)[g.axis]);
            return (
              <div
                key={g.axis}
                className="desk-divider"
                role="separator"
                tabIndex={0}
                data-axis={g.axis}
                aria-label={horizontal ? "Resize rows" : "Resize columns"}
                aria-orientation={horizontal ? "horizontal" : "vertical"}
                aria-valuemin={Math.round(g.min * 100)}
                aria-valuemax={Math.round(g.max * 100)}
                aria-valuenow={Math.round(value * 100)}
                title="Drag to resize · Double-click to reset"
                onDoubleClick={reset}
                onPointerDown={(e) => begin(e, { axis: g.axis })}
                style={
                  horizontal
                    ? { top: pct(value), left: pct(g.start), width: pct(g.end - g.start) }
                    : { left: pct(value), top: pct(g.start), height: pct(g.end - g.start) }
                }
                onKeyDown={(e) => {
                  const step = (e.shiftKey ? 48 : 12) / (horizontal ? size.height : size.width);
                  if (e.key === (horizontal ? "ArrowDown" : "ArrowRight")) move(value + step);
                  else if (e.key === (horizontal ? "ArrowUp" : "ArrowLeft")) move(value - step);
                  else if (e.key === "Home") move(g.min);
                  else if (e.key === "End") move(g.max);
                  else if (e.key === "Enter") reset();
                  else return;
                  e.preventDefault();
                  e.stopPropagation();
                }}
              />
            );
          })}
        {preview?.hint && (
          <div className="desk-snap-hint" style={place(preview.hint)}>
            <span>{preview.label}</span>
          </div>
        )}
      </div>
      {isTauri() && <WindowChrome tabs={{ begin, menu, setMenu }} />}
    </>
  );
}
