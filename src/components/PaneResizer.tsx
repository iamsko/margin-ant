import { useCallback, useEffect, useRef, useState } from "react";

interface PaneResizerProps {
  /** Current width, in pixels, of the pane this handle controls. */
  value: number;
  min: number;
  max: number;
  /** Width restored on double-click. */
  defaultValue: number;
  label: string;
  onChange: (next: number) => void;
}

/**
 * Vertical splitter between two workspace panes.
 * Drag with the pointer, or focus it and use the arrow / Home / End keys.
 * Double-click restores the default width.
 */
export function PaneResizer({
  value,
  min,
  max,
  defaultValue,
  label,
  onChange,
}: PaneResizerProps) {
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startX: number; startValue: number } | null>(null);

  const clamp = useCallback(
    (next: number) => Math.min(max, Math.max(min, next)),
    [min, max]
  );

  useEffect(() => {
    if (!dragging) return;

    const handleMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      onChange(clamp(drag.startValue + (event.clientX - drag.startX)));
    };

    const stopDragging = () => {
      dragRef.current = null;
      setDragging(false);
      document.documentElement.classList.remove("is-resizing-panes");
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", stopDragging);
    window.addEventListener("pointercancel", stopDragging);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", stopDragging);
      window.removeEventListener("pointercancel", stopDragging);
      document.documentElement.classList.remove("is-resizing-panes");
    };
  }, [dragging, clamp, onChange]);

  return (
    <div
      className={`pane-resizer${dragging ? " is-dragging" : ""}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(max)}
      tabIndex={0}
      title={`${label} — drag, or use arrow keys; double-click to reset`}
      data-testid="pane-resizer"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        if (event.detail === 2) {
          onChange(clamp(defaultValue));
          return;
        }
        event.preventDefault();
        event.currentTarget.focus();
        dragRef.current = { startX: event.clientX, startValue: value };
        setDragging(true);
        document.documentElement.classList.add("is-resizing-panes");
      }}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 48 : 16;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          onChange(
            clamp(value + (event.key === "ArrowRight" ? step : -step))
          );
        } else if (event.key === "Home") {
          event.preventDefault();
          onChange(clamp(min));
        } else if (event.key === "End") {
          event.preventDefault();
          onChange(clamp(max));
        }
      }}
    >
      <span className="pane-resizer-grip" aria-hidden="true" />
    </div>
  );
}
