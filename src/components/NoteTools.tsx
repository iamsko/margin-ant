// Buttons in the note's top menu: templates, date and time, timers, and running a procedure step by step.
import { useEffect, useRef, useState } from "react";
import { CalendarClock, LayoutTemplate, ListChecks, Timer } from "lucide-react";
import { dateChoices } from "../lib/dateInsert";
import { describeDuration, parseDuration } from "../lib/timerTokens";
import { TemplatesPanel } from "./TemplatesPanel";
import { ProcedureRun } from "./ProcedureRun";
import "../styles/note-tools.css";

type Props = {
  noteTitle: string;
  getMarkdown: () => string;
  setMarkdown: (md: string) => void;
  /** Puts Markdown at the cursor. */
  insertMarkdown: (md: string) => void;
  /** Puts plain text at the cursor. */
  insertText: (text: string) => void;
};

const PRESETS = [60, 120, 300, 600, 900, 1800, 3600];

function useOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open, close]);
  return ref;
}

export function NoteTools({ noteTitle, getMarkdown, setMarkdown, insertMarkdown, insertText }: Props) {
  const [menu, setMenu] = useState<"date" | "timer" | null>(null);
  const [templates, setTemplates] = useState(false);
  const [run, setRun] = useState(false);
  const [custom, setCustom] = useState("");
  const [now, setNow] = useState(() => new Date());
  const box = useOutside(menu !== null, () => setMenu(null));

  const open = (which: "date" | "timer") => { setNow(new Date()); setMenu(m => (m === which ? null : which)); };
  const customSeconds = parseDuration(custom);

  return (
    <div className="note-tools" ref={box}>
      <button type="button" className="ghost-btn" title="Templates" aria-label="Templates" aria-pressed={templates} data-testid="note-templates-btn"
        onClick={() => { setMenu(null); setTemplates(v => !v); }}><LayoutTemplate size={14} /></button>

      <div className="nt-anchor">
        <button type="button" className="ghost-btn" title="Insert the date or time" aria-label="Insert the date or time" aria-expanded={menu === "date"} data-testid="note-date-btn"
          onClick={() => open("date")}><CalendarClock size={14} /></button>
        {menu === "date" && (
          <div className="nt-menu" role="menu" aria-label="Date and time">
            {dateChoices(now).map(c => (
              <button key={c.id} type="button" role="menuitem" onClick={() => { insertText(c.text); setMenu(null); }}>
                <span>{c.text}</span><small>{c.label}</small>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="nt-anchor">
        <button type="button" className="ghost-btn" title="Add a timer" aria-label="Add a timer" aria-expanded={menu === "timer"} data-testid="note-timer-btn"
          onClick={() => open("timer")}><Timer size={14} /></button>
        {menu === "timer" && (
          <div className="nt-menu nt-timer" role="menu" aria-label="Timer">
            {PRESETS.map(s => (
              <button key={s} type="button" role="menuitem" onClick={() => { insertText(`{timer ${describeDuration(s)}} `); setMenu(null); }}>{describeDuration(s)}</button>
            ))}
            <form className="nt-custom" onSubmit={e => { e.preventDefault(); if (customSeconds) { insertText(`{timer ${describeDuration(customSeconds)}} `); setCustom(""); setMenu(null); } }}>
              <input value={custom} onChange={e => setCustom(e.target.value)} placeholder="Your own: 7 min, 1:30…" aria-label="Custom time" />
              <button type="submit" disabled={!customSeconds}>Add</button>
            </form>
          </div>
        )}
      </div>

      <button type="button" className="ghost-btn" title="Run the steps in this note" aria-label="Run the steps in this note" data-testid="note-run-btn"
        onClick={() => { setMenu(null); setRun(true); }}><ListChecks size={14} /></button>

      <TemplatesPanel open={templates} onClose={() => setTemplates(false)} noteTitle={noteTitle} getMarkdown={getMarkdown}
        onUse={md => { insertMarkdown(md); setTemplates(false); }} />
      {run && <ProcedureRun title={noteTitle} getMarkdown={getMarkdown} setMarkdown={setMarkdown} onClose={() => setRun(false)} />}
    </div>
  );
}
