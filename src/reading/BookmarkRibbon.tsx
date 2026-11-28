import { useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Check } from "lucide-react";
import "./bookmarkRibbon.css";

interface BookmarkRibbonProps {
  saved: boolean;
  disabled?: boolean;
  onToggle: () => void;
}

interface Pull {
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
}

const pullThreshold = 22;
const tapTolerance = 8;

export function BookmarkRibbon({saved, disabled = false, onToggle}: BookmarkRibbonProps) {
  const gesture = useRef<Pull | null>(null);
  const suppressClick = useRef(false);
  const [extension, setExtension] = useState(0);
  const [pulling, setPulling] = useState(false);

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (disabled || !event.isPrimary || event.button !== 0) return;
    suppressClick.current = false;
    gesture.current = {pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false};
    event.currentTarget.setPointerCapture(event.pointerId);
    setPulling(true);
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const pull = gesture.current;
    if (!pull || event.pointerId !== pull.pointerId) return;
    const dy = event.clientY - pull.startY;
    const dx = event.clientX - pull.startX;
    if (Math.hypot(dx, dy) > tapTolerance) pull.moved = true;
    setExtension(dy > Math.abs(dx) ? Math.min(48, dy * 0.8) : 0);
  }

  function finish(event: PointerEvent<HTMLButtonElement>, cancelled: boolean) {
    const pull = gesture.current;
    if (!pull || event.pointerId !== pull.pointerId) return;
    gesture.current = null;
    const dx = event.clientX - pull.startX;
    const dy = event.clientY - pull.startY;
    const dragged = pull.moved || Math.hypot(dx, dy) > tapTolerance;
    suppressClick.current = cancelled || dragged;
    setPulling(false);
    setExtension(0);
    if (!cancelled && !disabled && dy >= pullThreshold && dy > Math.abs(dx)) onToggle();
  }

  const hint = saved ? "Remove bookmark" : "Bookmark this place";
  return <div className="bookmark-ribbon-anchor">
    <button type="button" className="bookmark-ribbon" data-testid="reader-bookmark-ribbon"
      disabled={disabled} aria-label="Bookmark this place" aria-pressed={saved}
      aria-keyshortcuts="Control+S Meta+S"
      title={hint + " · Click or pull down. Ctrl/Cmd+S saves this place."}
      data-pulling={pulling || undefined} data-ready={extension >= pullThreshold * 0.8 || undefined}
      style={{"--ribbon-pull": extension + "px"} as CSSProperties}
      onPointerDown={start} onPointerMove={move} onPointerUp={event => finish(event, false)}
      onPointerCancel={event => finish(event, true)} onLostPointerCapture={event => finish(event, true)}
      onMouseDown={event => event.preventDefault()}
      onClick={event => {
        if (event.detail === 0 || !suppressClick.current) onToggle();
      }}>
      <span className="bookmark-ribbon-cloth" aria-hidden="true">
        <Check className="bookmark-ribbon-check" size={12} strokeWidth={2.25}/>
      </span>
    </button>
  </div>;
}
