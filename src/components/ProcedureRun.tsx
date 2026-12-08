// Runs the checklist in a note one step at a time: big text, the tools and torque, a picture, a timer, and a button to tick it off.
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { parseSteps, setStepChecked } from "../lib/procedure";
import { formatClock } from "../lib/timerTokens";
import { subscribeTimers, timerState, toggleTimer, resetTimer } from "../lib/timerRuntime";
import { mediaSrc } from "../lib/mediaSrc";

function StepTimer({ id, seconds }: { id: string; seconds: number }) {
  const [, tick] = useState(0);
  useEffect(() => subscribeTimers(() => tick(n => n + 1)), []);
  const t = timerState(id, seconds);
  const running = t.endsAt !== null;
  return (
    <span className="run-timer" data-state={t.done ? "done" : running ? "running" : "idle"}>
      <button type="button" onClick={() => toggleTimer(id, seconds)}>{t.done ? "Done, again" : `${running ? "Pause" : "Start"} ${formatClock(t.left)}`}</button>
      {(t.done || t.left < t.total) && <button type="button" className="run-reset" onClick={() => resetTimer(id, seconds)}>Reset</button>}
    </span>
  );
}

export function ProcedureRun({ title, getMarkdown, setMarkdown, onClose }: {
  title: string; getMarkdown: () => string; setMarkdown: (md: string) => void; onClose: () => void;
}) {
  const [md, setMd] = useState(getMarkdown);
  const steps = useMemo(() => parseSteps(md), [md]);
  const [at, setAt] = useState(() => Math.max(0, steps.findIndex(s => !s.checked)));
  const step = steps[at];

  const tick = (line: number, checked: boolean) => { const next = setStepChecked(getMarkdown(), line, checked); setMarkdown(next); setMd(next); };
  const done = steps.filter(s => s.checked).length;
  const go = (n: number) => setAt(Math.min(Math.max(0, n), steps.length - 1));

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(at + 1);
      else if (e.key === "ArrowLeft") go(at - 1);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });

  return createPortal(
    <div className="run-backdrop" role="dialog" aria-modal="true" aria-label="Run the steps" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="run-card">
        <header>
          <span>{title || "Untitled"}</span>
          <small>{steps.length ? `${done} of ${steps.length} done` : ""}</small>
          <button type="button" className="run-x" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </header>
        {!step ? (
          <p className="run-empty">This note has no steps yet. Make a checklist (a line starting with <code>- [ ]</code>) and each item becomes a step. Add <code>{"{tool: 17 mm socket}"}</code>, <code>{"{torque: 35 Nm}"}</code> or <code>{"{timer 5 min}"}</code> to a step. The Templates button has a ready-made Procedure.</p>
        ) : (
          <>
            <div className="run-bar" role="tablist" aria-label="Steps">
              {steps.map((s, i) => <button key={s.line} type="button" role="tab" aria-selected={i === at} aria-label={`Step ${i + 1}`} data-done={s.checked || undefined} onClick={() => setAt(i)} />)}
            </div>
            <div className="run-step" data-done={step.checked || undefined}>
              <small>Step {at + 1} of {steps.length}</small>
              <h2>{step.text || "Untitled step"}</h2>
              {(step.tools.length > 0 || step.torque.length > 0) && (
                <div className="run-chips">
                  {step.tools.map((t, i) => <span key={`t${i}`} className="run-chip">Tool · {t}</span>)}
                  {step.torque.map((t, i) => <span key={`q${i}`} className="run-chip">Torque · {t}</span>)}
                </div>
              )}
              {step.images.map((img, i) => <img key={i} src={mediaSrc(img.src)} alt={img.alt} />)}
              {step.notes.map((n, i) => <p key={i} className="run-note">{n}</p>)}
              {step.timers.map((t, i) => <StepTimer key={i} id={`run:${step.line}:${i}`} seconds={t.seconds} />)}
            </div>
            <footer>
              <button type="button" onClick={() => go(at - 1)} disabled={at === 0}><ArrowLeft size={15} /> Back</button>
              <span />
              <button type="button" className="is-main" onClick={() => { tick(step.line, !step.checked); if (!step.checked) go(at + 1); }}>
                <Check size={15} /> {step.checked ? "Undo" : at === steps.length - 1 ? "Finish" : "Done, next"}
              </button>
              <button type="button" onClick={() => go(at + 1)} disabled={at === steps.length - 1}>Skip <ArrowRight size={15} /></button>
            </footer>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
