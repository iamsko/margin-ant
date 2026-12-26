// The desk lamp's switch: one quiet button in the top bar, beside the window buttons.
import { LampDesk } from "lucide-react";
import { createPortal } from "react-dom";
import { LAMP_TOGGLE_EVENT } from "../lib/useDeskLamp";
import "../styles/lamp-button.css";

export function LampButton({ on }: { on: boolean }) {
  return createPortal(
    <button type="button" className="lamp-button" aria-pressed={on} data-on={on || undefined}
      aria-label={on ? "Turn the lamp off" : "Turn the lamp on"} title={on ? "Lamp off (Ctrl+Shift+L)" : "Lamp on (Ctrl+Shift+L)"}
      onClick={() => window.dispatchEvent(new CustomEvent(LAMP_TOGGLE_EVENT))} data-testid="lamp-button">
      <LampDesk size={14} strokeWidth={1.75} />
    </button>, document.body
  );
}
