import { AppSelect } from "../components/AppSelect";
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Type, X } from "lucide-react";
import type { Place } from "./locations";
import { measureSpread, printTurnEvent, restorePrintedPlace, type Spread } from "./printPagination";
import "./printEdition.css";

export interface EditionPreferences {
  layout: "scroll" | "print";
  face: "book" | "humanist" | "sans";
  margin: "compact" | "regular" | "wide";
  leading: "close" | "standard" | "open";
  size: number;
}
const defaults: EditionPreferences = { layout: "scroll", face: "book", margin: "regular", leading: "standard", size: 18 };
const preferenceKey = (id: string) => "folio.reader.edition." + id;
function readPreferences(id: string): EditionPreferences {
  try {
    const value = JSON.parse(localStorage.getItem(preferenceKey(id)) || "{}");
    return {
      layout: value.layout === "print" ? "print" : "scroll",
      face: value.face === "humanist" || value.face === "sans" ? value.face : "book",
      margin: value.margin === "compact" || value.margin === "wide" ? value.margin : "regular",
      leading: value.leading === "close" || value.leading === "open" ? value.leading : "standard",
      size: Number.isFinite(value.size) ? Math.min(36, Math.max(13, Math.round(value.size))) : 18,
    };
  } catch { return { ...defaults }; }
}

const initialSpread: Spread = { index: 0, count: 1, pages: 1, columns: 1, stride: 0 };

export function usePrintEdition(bookId: string, enabled: boolean, rootRef: RefObject<HTMLElement | null>,
  page: unknown, placeRef: RefObject<Place>, onTurn: () => void) {
  const [settings, setPreferences] = useState(() => readPreferences(bookId));
  const [spread, setSpread] = useState(initialSpread);
  const paged = enabled && settings.layout === "print";
  const currentTurn = useRef(onTurn);
  currentTurn.current = onTurn;
  function setSettings(next: EditionPreferences) {
    setPreferences(next);
    try { localStorage.setItem(preferenceKey(bookId), JSON.stringify(next)); } catch { /* Preferences last for the current session. */ }
  }
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!paged || !root || !page) return;
    function measure() {
      const next = measureSpread(root!);
      if (next) setSpread(old => old.index === next.index && old.pages === next.pages && old.columns === next.columns && old.stride === next.stride ? old : next);
    }
    function turned() { measure(); currentTurn.current(); }
    let frame = 0;
    function reflow() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        restorePrintedPlace(root!, placeRef.current);
        measure();
      });
    }
    const observer = new ResizeObserver(reflow);
    observer.observe(root);
    root.addEventListener(printTurnEvent, turned);
    root.addEventListener("load", reflow, true);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      root.removeEventListener(printTurnEvent, turned);
      root.removeEventListener("load", reflow, true);
    };
  }, [paged, page, placeRef, rootRef, settings]);

  const style = enabled ? {
    "--edition-font": { book: "Georgia, 'Times New Roman', serif", humanist: "Cambria, Charter, Georgia, serif", sans: "var(--font-sans)" }[settings.face],
    "--edition-leading": { close: 1.45, standard: 1.68, open: 1.92 }[settings.leading],
    "--edition-margin": { compact: "clamp(14px, 2.4cqw, 32px)", regular: "clamp(20px, 3.8cqw, 52px)", wide: "clamp(28px, 5.5cqw, 76px)" }[settings.margin],
  } as CSSProperties : undefined;
  return { settings, setSettings, paged, spread, style };
}

export function EditionSettings({ settings, onChange }: { settings: EditionPreferences; onChange: (value: EditionPreferences) => void }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  function close() { setOpen(false); trigger.current?.focus({ preventScroll: true }); }
  return <div className="edition-settings" ref={wrap} onKeyDown={event => {
    if (open && event.key === "Escape") { event.stopPropagation(); event.preventDefault(); close(); }
  }}>
    <button type="button" ref={trigger} data-testid="reader-edition" title="Reading appearance"
      aria-label="Reading appearance" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
      <Type size={17}/><span>Appearance</span>
    </button>
    {open && <div id={id} className="edition-popover" role="dialog" aria-label="Reading appearance">
      <div className="edition-heading"><strong>Reading appearance</strong><button type="button" title="Close appearance" aria-label="Close appearance" onClick={close}><X size={15}/></button></div>
      <fieldset><legend>Layout</legend><div className="edition-choices">
        <button type="button" data-testid="edition-scroll" aria-pressed={settings.layout === "scroll"} onClick={() => onChange({...settings, layout:"scroll"})}>Scrolling</button>
        <button type="button" data-testid="edition-print" aria-pressed={settings.layout === "print"} onClick={() => onChange({...settings, layout:"print"})}>Printed pages</button>
      </div></fieldset>
      <label>Typeface<AppSelect value={settings.face} onChange={e => onChange({...settings, face:e.target.value as EditionPreferences["face"]})}>
        <option value="book">Georgia</option><option value="humanist">Cambria</option><option value="sans">Sans serif</option>
      </AppSelect></label>
      <label>Text size<input aria-label="Text size" type="range" min="13" max="36" value={settings.size} onChange={e => onChange({...settings, size:Number(e.target.value)})}/><output>{settings.size} px</output></label>
      <label>Margins<AppSelect value={settings.margin} onChange={e => onChange({...settings, margin:e.target.value as EditionPreferences["margin"]})}>
        <option value="compact">Narrow</option><option value="regular">Standard</option><option value="wide">Wide</option>
      </AppSelect></label>
      <label>Line spacing<AppSelect value={settings.leading} onChange={e => onChange({...settings, leading:e.target.value as EditionPreferences["leading"]})}>
        <option value="close">Close</option><option value="standard">Standard</option><option value="open">Open</option>
      </AppSelect></label>
    </div>}
  </div>;
}
