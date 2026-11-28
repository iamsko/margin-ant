import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { Trash2 } from "lucide-react";
import { ModalDialog } from "./ModalDialog";
import "./holdDelete.css";

const HOLD_DURATION_MS = 800;
const DECAY_DURATION_MS = 180;
const RING_RADIUS = 6;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function HoldContent({
  progress,
  holding,
  label,
}: {
  progress: number;
  holding: boolean;
  label: string;
}) {
  const dashOffset = RING_CIRCUMFERENCE * (1 - Math.max(0, Math.min(1, progress)));
  const percent = Math.min(99, Math.max(1, Math.round(progress * 100)));
  const displayLabel = holding ? `Holding… ${percent}%` : label;

  return (
    <>
      <span className="folio-hold-icon-cluster" aria-hidden="true">
        <svg className="folio-hold-ring" width="16" height="16" viewBox="0 0 16 16">
          <circle
            className="folio-hold-ring-track"
            cx="8"
            cy="8"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="1.75"
          />
          <circle
            className="folio-hold-ring-arc"
            cx="8"
            cy="8"
            r={RING_RADIUS}
            fill="none"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <Trash2 size={14} className="folio-hold-trash" />
      </span>
      <span className="folio-hold-label">{displayLabel}</span>
    </>
  );
}

export function HoldDelete({
  onComplete,
  disabled = false,
  testId,
  label = "Hold to Delete",
}: {
  onComplete: () => void;
  disabled?: boolean;
  testId?: string;
  label?: string;
}) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const sourceRef = useRef<string | null>(null);
  const startTimeRef = useRef<number>(0);
  const progressRef = useRef<number>(0);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0);

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const syncProgress = useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(1, next));
    progressRef.current = clamped;
    buttonRef.current?.style.setProperty("--hold-progress", clamped.toFixed(4));
    setProgress(clamped);
  }, []);

  const cancel = useCallback(() => {
    const wasHolding = sourceRef.current !== null;
    sourceRef.current = null;
    if (wasHolding) {
      setHolding(false);
    }
    stopRaf();

    const startProgress = progressRef.current;
    if (startProgress <= 0.002) {
      if (startProgress !== 0) syncProgress(0);
      return;
    }

    const decayStart = performance.now();
    const totalDecayMs = Math.max(60, DECAY_DURATION_MS * startProgress);
    const stepDecay = (now: number) => {
      if (sourceRef.current !== null) return;
      const t = Math.min(1, Math.max(0, (now - decayStart) / totalDecayMs));
      const eased = startProgress * (1 - t) * (1 - t);
      if (t >= 1 || eased <= 0.002) {
        rafRef.current = null;
        syncProgress(0);
        return;
      }
      syncProgress(eased);
      rafRef.current = window.requestAnimationFrame(stepDecay);
    };
    rafRef.current = window.requestAnimationFrame(stepDecay);
  }, [stopRaf, syncProgress]);

  const begin = useCallback(
    (inputSource: string) => {
      if (disabled || sourceRef.current !== null) return;
      stopRaf();
      sourceRef.current = inputSource;
      setHolding(true);

      const resumeOffset = progressRef.current * HOLD_DURATION_MS;
      startTimeRef.current = performance.now() - resumeOffset;

      const stepHold = (now: number) => {
        if (sourceRef.current !== inputSource) return;
        const elapsed = Math.max(0, now - startTimeRef.current);
        const next = Math.min(1, elapsed / HOLD_DURATION_MS);
        syncProgress(next);

        if (next >= 1) {
          rafRef.current = null;
          sourceRef.current = null;
          setHolding(false);
          syncProgress(0);
          onCompleteRef.current();
          return;
        }
        rafRef.current = window.requestAnimationFrame(stepHold);
      };

      rafRef.current = window.requestAnimationFrame(stepHold);
    },
    [disabled, stopRaf, syncProgress]
  );

  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) cancel();
    };
    const handleKeyCancel = (event: KeyboardEvent) => {
      if (event.key === "Escape" && sourceRef.current !== null) {
        cancel();
      }
    };
    const handleMouseUp = () => {
      if (sourceRef.current === "mouse") cancel();
    };
    window.addEventListener("blur", cancel);
    window.addEventListener("mouseup", handleMouseUp);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("keydown", handleKeyCancel, true);
    return () => {
      stopRaf();
      window.removeEventListener("blur", cancel);
      window.removeEventListener("mouseup", handleMouseUp);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("keydown", handleKeyCancel, true);
    };
  }, [cancel, stopRaf]);

  useEffect(() => {
    if (disabled) cancel();
  }, [disabled, cancel]);

  return (
    <button
      ref={buttonRef}
      className="folio-hold-delete"
      type="button"
      disabled={disabled}
      data-testid={testId}
      data-holding={holding}
      data-active={holding || progress > 0}
      aria-label={label}
      style={{ "--hold-progress": progress.toFixed(4) } as CSSProperties}
      onClick={e => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerDown={e => {
        if (disabled || (e.pointerType === "touch" && !e.isPrimary) || e.button !== 0) return;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Synthetic pointer events in headless automation may not have an active pointerId.
        }
        begin(`pointer:${e.pointerId}`);
      }}
      onMouseDown={e => {
        if (disabled || e.button !== 0 || sourceRef.current !== null) return;
        begin("mouse");
      }}
      onPointerMove={e => {
        if (sourceRef.current !== `pointer:${e.pointerId}`) return;
        const r = e.currentTarget.getBoundingClientRect();
        const pad = 14;
        if (
          e.clientX < r.left - pad ||
          e.clientX > r.right + pad ||
          e.clientY < r.top - pad ||
          e.clientY > r.bottom + pad
        ) {
          cancel();
        }
      }}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onKeyDown={e => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) begin(`key:${e.key}`);
        } else if (e.key === "Escape") {
          cancel();
        }
      }}
      onKeyUp={e => {
        if (`key:${e.key}` === sourceRef.current) {
          e.preventDefault();
          cancel();
        }
      }}
      onContextMenu={e => e.preventDefault()}
    >
      <span className="folio-hold-bar" aria-hidden="true" />
      <span className="folio-hold-layer is-base">
        <HoldContent progress={progress} holding={holding} label={label} />
      </span>
      <span className="folio-hold-layer is-fill" aria-hidden="true">
        <HoldContent progress={progress} holding={holding} label={label} />
      </span>
    </button>
  );
}

let pending = false;
export function confirmRemoval(title: string): Promise<boolean> {
  if (pending) return Promise.resolve(false);
  pending = true;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  return new Promise(resolve => {
    let done = false;
    function finish(confirmed: boolean) {
      if (done) return;
      done = true;
      root.unmount();
      host.remove();
      pending = false;
      resolve(confirmed);
    }
    root.render(
      <ModalDialog
        open
        title={title}
        onClose={() => finish(false)}
        footer={
          <>
            <button autoFocus className="btn-secondary" onClick={() => finish(false)}>
              Cancel
            </button>
            <HoldDelete onComplete={() => finish(true)} />
          </>
        }
      >
        <p className="dialog-description">Press and hold to delete. Release early to cancel.</p>
      </ModalDialog>
    );
  });
}
