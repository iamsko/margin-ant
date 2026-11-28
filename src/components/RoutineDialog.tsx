import { HoldDelete } from "./HoldDelete";
import { useId, useRef, useState } from "react";
import { Check, Scissors, Trash2 } from "lucide-react";
import { createHabit, deleteHabit, setRoutineWindow, splitHabit, updateHabit } from "../lib/api";
import { BLOCK_COLORS, fmtDuration, fmtTime } from "../lib/dayPlan";
import { DAY_MINUTES, clockInput, elapsed, readClock } from "../lib/routine";
import type { HabitStatus, RoutineWindow } from "../types";
import { ModalDialog } from "./ModalDialog";
import "../styles/routine-presets.css";

const WINDOW_PRESETS = [
  { label: "Midnight – 5 AM", start: 0, duration: 300 },
  { label: "5 AM – noon", start: 300, duration: 420 },
  { label: "Full day", start: 0, duration: DAY_MINUTES },
];

export type RoutineAction =
  | { type: "create"; start: number; duration: number; color: string }
  | { type: "edit" | "split" | "delete"; habit: HabitStatus }
  | { type: "window"; window: RoutineWindow };

interface Props {
  action: RoutineAction;
  onChangeAction: (action: RoutineAction) => void;
  onClose: () => void;
  onSaved: () => void;
}

export function RoutineDialog({ action, onChangeAction, onClose, onSaved }: Props) {
  const formId = useId();
  const habit = "habit" in action ? action.habit : undefined;
  const initialStart = action.type === "window" ? action.window.startMin :
    action.type === "create" ? action.start : action.habit.time_min;
  const initialDuration = action.type === "window" ? action.window.durationMin :
    action.type === "create" ? action.duration : action.habit.duration_min;
  const [name, setName] = useState(habit?.name ?? "");
  const [start, setStart] = useState(clockInput(initialStart));
  const [end, setEnd] = useState(clockInput(initialStart + initialDuration));
  const [hours, setHours] = useState(String(Math.floor(initialDuration / 60)));
  const [minutes, setMinutes] = useState(String(initialDuration % 60));
  const [color, setColor] = useState(action.type === "create" ? action.color : habit?.color);
  const [splitAt, setSplitAt] = useState(clockInput(initialStart + Math.floor(initialDuration / 2)));
  const [secondName, setSecondName] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState("");
  const startMin = readClock(start);
  const endMin = readClock(end);
  const duration = Number(hours) * 60 + Number(minutes);
  const validDuration = (h: string, m: string) =>
    Number.isInteger(+h) && Number.isInteger(+m) && +h >= 0 && +m >= 0 && +m < 60
    && (+h * 60 + +m) >= 1 && (+h * 60 + +m) <= DAY_MINUTES;
  const validTimes = startMin !== undefined && endMin !== undefined && validDuration(hours, minutes);
  const splitMinute = readClock(splitAt);
  const firstPart = splitMinute === undefined ? 0 : elapsed(initialStart, splitMinute);
  const splitValid = firstPart > 0 && firstPart < initialDuration;
  const dirty = habit && (name.trim() !== habit.name || startMin !== initialStart ||
    duration !== initialDuration || color !== habit.color);
  const canSubmit = action.type === "delete" || (action.type === "split" ?
    splitValid && !!secondName.trim() : validTimes && (action.type === "window" || !!name.trim()));
  const title = { create: "Add routine block", edit: "Edit routine block", split: "Split block",
    delete: "Delete routine block?", window: "Planning window" }[action.type];
  const submitText = { create: "Add block", edit: "Save changes", split: "Split block",
    delete: "Delete block", window: "Save window" }[action.type];

  function updateDuration(h: string, m: string) {
    setHours(h);
    setMinutes(m);
    setEnd(startMin !== undefined && validDuration(h, m) ? clockInput(startMin + +h * 60 + +m) : "");
  }

  function updateStart(value: string) {
    setStart(value);
    const newStart = readClock(value);
    setEnd(newStart !== undefined && validDuration(hours, minutes) ? clockInput(newStart + duration) : "");
  }

  function usePreset(from: number, length: number) {
    setStart(clockInput(from));
    setEnd(clockInput(from + length));
    setHours(String(Math.floor(length / 60)));
    setMinutes(String(length % 60));
  }

  function updateEnd(value: string) {
    setEnd(value);
    const newEnd = readClock(value);
    if (startMin === undefined || newEnd === undefined) return;
    const length = elapsed(startMin, newEnd);
    setHours(String(Math.floor(length / 60)));
    setMinutes(String(length % 60));
  }

  async function submit() {
    if (!canSubmit || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      switch (action.type) {
        case "create":
          await createHabit(name.trim(), startMin!, color!, duration);
          break;
        case "edit":
          await updateHabit(action.habit.id, { name: name.trim(), timeMin: startMin, color, durationMin: duration });
          break;
        case "split":
          await splitHabit(action.habit.id, firstPart, secondName.trim());
          break;
        case "delete":
          await deleteHabit(action.habit.id);
          break;
        case "window":
          await setRoutineWindow(startMin!, duration);
          break;
      }
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const isBlock = action.type === "edit" || action.type === "create";
  return (
    <ModalDialog open title={title} onClose={onClose} testId="routine-dialog" footer={
      <>
        {action.type === "edit" && <button type="button" className="routine-delete" title="Delete block"
          aria-label="Delete block" disabled={busy} onClick={() => onChangeAction({ type: "delete", habit: action.habit })}>
          <Trash2 size={16} />
        </button>}
        <button className="btn-secondary" type="button" onClick={onClose}>Cancel</button>
        {action.type==="delete"?<HoldDelete disabled={!canSubmit||busy} onComplete={()=>void submit()}/>:
        <button className="btn-primary" type="submit" form={formId} disabled={!canSubmit||busy}>{busy?"Saving…":submitText}</button>}
      </>
    }>
      <form id={formId} className="routine-form" onSubmit={e=>{e.preventDefault();if(action.type!=="delete")void submit();}}>
        {isBlock && <label>Block name<input autoFocus required value={name} placeholder="e.g. Reading"
          onChange={(e) => setName(e.target.value)} data-testid="habit-add" /></label>}
        {(isBlock || action.type === "window") && <>
          {action.type === "window" && <div className="routine-presets" role="group" aria-label="Planning window presets">
            {WINDOW_PRESETS.map(preset => <button type="button" key={preset.label}
              aria-pressed={startMin === preset.start && duration === preset.duration}
              onClick={() => usePreset(preset.start, preset.duration)}>{preset.label}</button>)}
          </div>}
          <div className="routine-fields">
            <label>Start time<input type="time" step="60" required value={start} onChange={(e) => updateStart(e.target.value)} /></label>
            <label>End time<input type="time" step="60" required value={end} onChange={(e) => updateEnd(e.target.value)} /></label>
          </div>
          <fieldset className="routine-duration">
            <legend>Duration</legend>
            <div className="routine-fields">
              <label><input type="number" min="0" max="24" step="1" value={hours} onChange={(e) => updateDuration(e.target.value, minutes)} />hours</label>
              <label><input type="number" min="0" max="59" step="1" value={minutes} onChange={(e) => updateDuration(hours, e.target.value)} />minutes</label>
            </div>
          </fieldset>
          {validTimes && startMin + duration >= DAY_MINUTES && <p className="routine-note">Ends at {fmtTime(startMin + duration)} the next day.</p>}
          {isBlock && <fieldset className="routine-colors"><legend>Color</legend>
            {BLOCK_COLORS.map((option) => <button key={option.id} aria-label={option.label} aria-pressed={color === option.id}
              title={option.label} style={{ backgroundColor: `var(--routine-${option.id}, ${option.hex})` }} type="button" onClick={() => setColor(option.id)}>
              {color === option.id && <Check size={15} strokeWidth={2.8} />}
            </button>)}
          </fieldset>}
          {action.type === "edit" && action.habit.duration_min > 1 && <div className="routine-split-action">
            <button type="button" className="routine-text-button" disabled={!!dirty || busy}
              onClick={() => onChangeAction({ type: "split", habit: action.habit })}><Scissors size={14} />Split this block</button>
            {dirty && <small>Save your changes to split this block.</small>}
          </div>}
        </>}
        {action.type === "split" && <>
          <p className="routine-note">{action.habit.name} · {fmtTime(initialStart)} – {fmtTime(initialStart + initialDuration)}</p>
          <label>Split at<input autoFocus type="time" step="60" value={splitAt} required onChange={(e) => setSplitAt(e.target.value)} /></label>
          <label>Second block name<input value={secondName} required placeholder="e.g. Study"
            onChange={(e) => setSecondName(e.target.value)} /></label>
          <p className="routine-note" aria-live="polite">{splitValid
            ? `${fmtDuration(firstPart)} for ${action.habit.name}, then ${fmtDuration(initialDuration - firstPart)} for ${secondName.trim() || "the second block"}.`
            : "Choose a time inside the block so both parts last at least one minute."}</p>
        </>}
        {action.type === "delete" && <p className="routine-note">“{action.habit.name}” will be removed from your daily routine, including its check-in history.</p>}
        {error && <p className="routine-error" role="alert">{error}</p>}
      </form>
    </ModalDialog>
  );
}
