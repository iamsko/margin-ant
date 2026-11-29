import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { ImagePlus, Minus, Pause, Play, Plus } from "lucide-react";
import { coverMoves, coverTrouble, MAX_ZOOM, panFrame, zoomFrame, type CoverFrame, type Size } from "../lib/coverFrame";
import { useCoversPaused } from "../lib/coverMotion";
import { CoverMedia } from "./CoverMedia";

interface Props {
  /** Address of the cover, or null when there is none yet. */
  url: string | null;
  frame: CoverFrame;
  onFrame: (frame: CoverFrame) => void;
  busy: boolean;
  /** A file is being dragged over the window. */
  dropping: boolean;
  onChoose: () => void;
  onRemove: () => void;
}

/** The large frame where a cover is added, moved and zoomed, shaped like it appears in the list. */
export function CoverEditor({ url, frame, onFrame, busy, dropping, onChoose, onRemove }: Props) {
  const stage = useRef<HTMLDivElement>(null);
  const media = useRef<Size>({ width: 0, height: 0 });
  const held = useRef<{ x: number; y: number } | null>(null);
  const latest = useRef(frame);
  latest.current = frame;
  const startPaused = useCoversPaused();
  const [paused, setPaused] = useState(startPaused);
  const [broken, setBroken] = useState(false);
  const [moved, setMoved] = useState(false);
  const moves = url !== null && coverMoves(url);
  const adjustable = url !== null && !broken && frame.fit === "fill";

  useEffect(() => { setBroken(false); setMoved(false); setPaused(startPaused); media.current = { width: 0, height: 0 }; }, [url, startPaused]);

  const pan = (dx: number, dy: number) => {
    const box = stage.current?.getBoundingClientRect();
    if (!box) return;
    const next = panFrame(latest.current, { dx, dy }, box, media.current);
    latest.current = next;
    onFrame(next);
    setMoved(true);
  };

  // The wheel zooms. React cannot stop the page scrolling from its own handler, so listen directly.
  useEffect(() => {
    const element = stage.current;
    if (!element || !adjustable) return;
    const zoom = (event: WheelEvent) => {
      event.preventDefault();
      const next = zoomFrame(latest.current, latest.current.zoom * Math.exp(-event.deltaY / 600));
      latest.current = next;
      onFrame(next);
    };
    element.addEventListener("wheel", zoom, { passive: false });
    return () => element.removeEventListener("wheel", zoom);
  }, [adjustable, onFrame]);

  const grab = (event: PointerEvent<HTMLDivElement>) => {
    if (!adjustable || event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    held.current = { x: event.clientX, y: event.clientY };
  };
  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (!held.current) return;
    pan(event.clientX - held.current.x, event.clientY - held.current.y);
    held.current = { x: event.clientX, y: event.clientY };
  };
  const letGo = () => { held.current = null; };

  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!adjustable || event.target !== event.currentTarget) return;
    const step = event.shiftKey ? 48 : 12;
    const direction: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
    };
    if (direction[event.key]) pan(...direction[event.key]);
    else if (event.key === "+" || event.key === "=") onFrame(zoomFrame(frame, frame.zoom + 0.1));
    else if (event.key === "-") onFrame(zoomFrame(frame, frame.zoom - 0.1));
    else return;
    event.preventDefault();
  };

  return (
    <div className="cover-editor">
      <div
        ref={stage}
        className={`cover-stage${url ? " has-cover" : ""}${adjustable ? " is-adjustable" : ""}${dropping ? " is-dropping" : ""}`}
        data-testid="cover-stage"
        {...(url ? {
          tabIndex: adjustable ? 0 : -1,
          role: "group",
          "aria-label": adjustable ? "Cover. Drag or use the arrow keys to move it, plus and minus to zoom." : "Cover",
        } : {})}
        onPointerDown={grab}
        onPointerMove={drag}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        onKeyDown={keys}
      >
        {url ? (
          <CoverMedia
            url={url}
            frame={frame}
            playing={!paused}
            onSize={(size) => { media.current = size; }}
            onFail={() => setBroken(true)}
          />
        ) : (
          <button type="button" className="cover-empty" onClick={onChoose} disabled={busy} data-testid="cover-choose">
            <ImagePlus aria-hidden="true" />
            <strong>Add a cover</strong>
            <span>Paste with <kbd>Ctrl</kbd> <kbd>V</kbd>, drop a file here, or click to browse</span>
            <small>Pictures, GIFs and MP4 or WebM clips up to 100 MB</small>
          </button>
        )}
        {adjustable && !moved && !busy ? <span className="cover-hint" aria-hidden="true">Drag to move, scroll to zoom</span> : null}
        {moves && !broken ? (
          <button type="button" className="cover-play" onClick={() => setPaused((was) => !was)} aria-label={paused ? "Play the cover" : "Pause the cover"}>
            {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
          </button>
        ) : null}
        {dropping ? <span className="cover-veil">Drop to use it as the cover</span> : null}
        {busy ? <span className="cover-veil" role="status"><span className="cover-spinner" aria-hidden="true" />Adding the cover…</span> : null}
      </div>

      {broken && url ? (
        <p className="cover-note" role="alert">
          {coverTrouble(url, navigator.userAgent)}
        </p>
      ) : null}

      {url ? (
        <div className="cover-tools">
          <div className="cover-zoom">
            <button type="button" aria-label="Zoom out" disabled={!adjustable || frame.zoom <= 1} onClick={() => onFrame(zoomFrame(frame, frame.zoom - 0.25))}><Minus aria-hidden="true" /></button>
            <input
              type="range"
              min={1}
              max={MAX_ZOOM}
              step={0.01}
              value={frame.zoom}
              disabled={!adjustable}
              aria-label="Zoom"
              aria-valuetext={`${Math.round(frame.zoom * 100)} percent`}
              onChange={(event) => onFrame(zoomFrame(frame, Number(event.target.value)))}
              data-testid="cover-zoom"
            />
            <button type="button" aria-label="Zoom in" disabled={!adjustable || frame.zoom >= MAX_ZOOM} onClick={() => onFrame(zoomFrame(frame, frame.zoom + 0.25))}><Plus aria-hidden="true" /></button>
          </div>
          <div className="cover-fit" role="group" aria-label="How the cover fits">
            <button type="button" aria-pressed={frame.fit === "fill"} onClick={() => onFrame({ ...frame, fit: "fill" })}>Fill</button>
            <button type="button" aria-pressed={frame.fit === "whole"} onClick={() => onFrame({ ...frame, fit: "whole" })} data-testid="cover-whole">Whole</button>
          </div>
          <span className="cover-tools-gap" />
          <button type="button" className="cover-link" onClick={onChoose} disabled={busy}>Replace</button>
          <button type="button" className="cover-link" onClick={onRemove} disabled={busy} data-testid="cover-remove">Remove</button>
        </div>
      ) : null}
    </div>
  );
}
