import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { diaryFonts, pageFont, type DiaryFont } from "./diaryFonts";
import "./diaryFonts.css";

export function DiaryFontPicker({value, pageNumber, onChange, disabled = false}: {
  value?: DiaryFont;
  pageNumber: number;
  onChange: (font: DiaryFont) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState({left: 0, bottom: 0});
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  const current = pageFont(value);

  useLayoutEffect(() => {
    if (!open) return;
    const locate = () => {
      const bounds = trigger.current?.getBoundingClientRect();
      if (bounds) setPosition({
        left: Math.max(8, Math.min(window.innerWidth - 212, bounds.left)),
        bottom: window.innerHeight - bounds.top + 6,
      });
    };
    locate();
    wrap.current?.querySelector<HTMLInputElement>("input:checked")?.focus({preventScroll:true});
    window.addEventListener("resize", locate);
    return () => window.removeEventListener("resize", locate);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (e:PointerEvent) => {
      if (e.target instanceof Node && !wrap.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus({preventScroll:true});
  }

  return <div className="diary-font-picker" ref={wrap}
    onBlur={e=>{if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);}}
    onKeyDown={e=>{
      if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); close(); }
    }}>
    <button ref={trigger} disabled={disabled} type="button" aria-label={`Page ${pageNumber} font: ${current.name}`}
      title={`Choose a typeface for page ${pageNumber}`} aria-expanded={open} aria-controls={id}
      onClick={()=>setOpen(prior=>!prior)}>
      <span className="diary-font-glyph" style={{fontFamily: current.family}}>Aa</span>Font<ChevronDown size={12}/>
    </button>
    {open && <fieldset id={id} className="diary-font-menu" style={position}>
      <legend className="visually-hidden">Page {pageNumber} typeface</legend>
      <div aria-hidden="true" className="diary-font-page">Page {pageNumber}</div>
      {(Object.keys(diaryFonts) as DiaryFont[]).map(font=>{
        const option = diaryFonts[font];
        return <label key={font}>
          <input type="radio" name={id} checked={option === current} value={font}
            onChange={()=>onChange(font)} onClick={close} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();close();}}}/>
          <span style={{fontFamily: option.family}}>{option.name}</span>
        </label>;
      })}
    </fieldset>}
  </div>;
}
