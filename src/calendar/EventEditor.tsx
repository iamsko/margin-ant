// A small card for writing and changing one event: the title, when it is, and a colour.
// Repeat, reminder, place and notes stay out of the way until they are wanted.
import { useEffect, useRef, useState } from "react";
import { AlignLeft, Bell, Check, MapPin, Plus, Repeat as RepeatIcon, Trash2, X, CalendarDays, ArrowRight } from "lucide-react";
import { addDays, daysBetween, formatTime, fromKey, type CalEvent, type CalendarList, type Repeat } from "./calendarModel";
import { Pick } from "./CalendarBits";

const REPEATS: { value: Repeat; label: string }[] = [
  { value: "none", label: "Never" }, { value: "daily", label: "Every day" }, { value: "weekdays", label: "Every weekday" },
  { value: "weekly", label: "Every week" }, { value: "monthly", label: "Every month" }, { value: "yearly", label: "Every year" },
];
const REMINDERS: { value: number | null; label: string }[] = [
  { value: null, label: "None" }, { value: 0, label: "At start" }, { value: 5, label: "5 min before" }, { value: 10, label: "10 min before" },
  { value: 30, label: "30 min before" }, { value: 60, label: "1 hour before" }, { value: 1440, label: "1 day before" },
];
const STEPS = Array.from({ length: 96 }, (_, i) => i * 15);
const duration = (m: number) => m < 60 ? `${m} min` : `${+(m / 60).toFixed(2)} h`;
const dayLabel = (key: string) => fromKey(key).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

type Extra = "repeat" | "remind" | "place" | "notes" | "days";

type Props = {
  event: CalEvent;
  isNew: boolean;
  occurrence: string;
  calendars: CalendarList[];
  hour24: boolean;
  done: boolean;
  onSave: (event: CalEvent) => void;
  onDelete: (scope: "one" | "all") => void;
  onToggleDone: () => void;
  onClose: () => void;
  onWantReminders: () => void;
};

/** Shows a date as words; clicking opens the system date picker. */
function DateButton({ value, min, onChange, label }: { value: string; min?: string; onChange: (v: string) => void; label: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <span className="cal-date">
      <button type="button" className="cal-pick-btn" aria-label={`${label}: ${dayLabel(value)}`}
        onClick={() => { try { input.current?.showPicker(); } catch { input.current?.focus(); } }}>{dayLabel(value)}</button>
      <input ref={input} type="date" tabIndex={-1} aria-hidden="true" value={value} min={min} onChange={e => e.target.value && onChange(e.target.value)} />
    </span>
  );
}

export function EventEditor(p: Props) {
  const [e, setE] = useState(p.event);
  const [open, setOpen] = useState<Set<Extra>>(new Set());
  const title = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { setE(p.event); setOpen(new Set()); }, [p.event]);
  useEffect(() => { if (p.isNew) { title.current?.focus(); title.current?.select(); } }, [p.isNew, p.event.id]);
  useEffect(() => { const el = title.current; if (el) { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; } }, [e.title]);

  const set = (patch: Partial<CalEvent>) => setE(cur => ({ ...cur, ...patch }));
  const save = () => p.onSave({ ...e, title: e.title.trim() || "Untitled event" });
  const changed = JSON.stringify(e) !== JSON.stringify(p.event);
  const shows = (x: Extra) => open.has(x) || (x === "repeat" && e.repeat !== "none") || (x === "remind" && e.remind !== null)
    || (x === "place" && !!e.location) || (x === "notes" && !!e.notes) || (x === "days" && e.endDate !== e.date);
  const reveal = (x: Extra) => setOpen(cur => new Set(cur).add(x));
  const hide = (x: Extra, patch: Partial<CalEvent>) => { setOpen(cur => { const n = new Set(cur); n.delete(x); return n; }); set(patch); };
  const color = p.calendars.find(c => c.id === e.calendarId)?.color ?? "slate";
  const start = e.start ?? 9 * 60, end = e.end ?? start + 60;

  const extras: { id: Extra; label: string; Icon: typeof Bell; patch: Partial<CalEvent> }[] = [
    { id: "repeat", label: "Repeat", Icon: RepeatIcon, patch: { repeat: "none", repeatUntil: null } },
    { id: "remind", label: "Reminder", Icon: Bell, patch: { remind: null } },
    { id: "place", label: "Place", Icon: MapPin, patch: { location: "" } },
    { id: "notes", label: "Notes", Icon: AlignLeft, patch: { notes: "" } },
    { id: "days", label: "More days", Icon: CalendarDays, patch: { endDate: e.date } },
  ];

  return (
    <aside className="cal-card" data-color={color} aria-label={p.isNew ? "New event" : "Edit event"}
      onKeyDown={ev => {
        ev.stopPropagation();
        if (ev.key === "Escape" && !ev.defaultPrevented) { ev.preventDefault(); p.onClose(); }
        if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); save(); }
      }}>
      <div className="cal-card-top">
        {!p.isNew && (
          <button type="button" className="cal-card-check" role="checkbox" aria-checked={p.done} aria-label="Done" title={p.done ? "Done" : "Mark done"}
            onClick={p.onToggleDone}>{p.done && <Check size={12} strokeWidth={3} />}</button>
        )}
        <textarea ref={title} className="cal-card-title" rows={1} value={e.title} placeholder="What’s happening?" aria-label="Title"
          onChange={ev => set({ title: ev.target.value.replace(/\n/g, " ") })}
          onKeyDown={ev => { if (ev.key === "Enter") { ev.preventDefault(); save(); } }} />
        <button type="button" className="cal-icon" aria-label="Close" onClick={p.onClose}><X size={15} /></button>
      </div>

      <div className="cal-card-when">
        <DateButton label="Day" value={e.date} onChange={date => set({ date, endDate: addDays(date, Math.max(0, daysBetween(e.date, e.endDate))) })} />
        {shows("days") && <><ArrowRight size={13} className="cal-card-arrow" aria-hidden="true" />
          <DateButton label="Last day" value={e.endDate} min={e.date} onChange={endDate => set({ endDate: endDate < e.date ? e.date : endDate })} /></>}
        {!e.allDay && (
          <span className="cal-card-times">
            <Pick label="Starts" value={start} scrollToValue
              options={STEPS.map(m => ({ value: m, label: formatTime(m, p.hour24) }))}
              onChange={m => set({ start: m, end: Math.min(m + (end - start), 24 * 60 - 1) })}>{formatTime(start, p.hour24)}</Pick>
            <span aria-hidden="true">–</span>
            <Pick label="Ends" value={end} scrollToValue
              options={STEPS.filter(m => m > start).map(m => ({ value: m, label: <>{formatTime(m, p.hour24)}<small>{duration(m - start)}</small></> }))}
              onChange={m => set({ end: m })}>{formatTime(end, p.hour24)}</Pick>
          </span>
        )}
        <button type="button" className="cal-card-allday" aria-pressed={e.allDay}
          onClick={() => set(e.allDay ? { allDay: false, start: 9 * 60, end: 10 * 60 } : { allDay: true, start: null, end: null })}>All day</button>
      </div>

      <div className="cal-card-colors" role="radiogroup" aria-label="Calendar">
        {p.calendars.map(c => (
          <button key={c.id} type="button" role="radio" data-color={c.color} aria-checked={e.calendarId === c.id} title={c.name}
            onClick={() => set({ calendarId: c.id })}><i />{e.calendarId === c.id && <span>{c.name}</span>}</button>
        ))}
      </div>

      {shows("repeat") && (
        <div className="cal-card-row"><RepeatIcon size={14} aria-hidden="true" />
          <Pick label="Repeat" value={e.repeat} options={REPEATS} onChange={repeat => set({ repeat })}>{REPEATS.find(r => r.value === e.repeat)!.label}</Pick>
          {e.repeat !== "none" && (e.repeatUntil
            ? <><span className="cal-card-muted">until</span><DateButton label="Until" value={e.repeatUntil} min={e.date} onChange={repeatUntil => set({ repeatUntil })} /></>
            : <button type="button" className="cal-card-link" onClick={() => set({ repeatUntil: addDays(e.date, 30) })}>Set an end</button>)}
          <button type="button" className="cal-icon cal-card-clear" aria-label="No repeat" onClick={() => hide("repeat", { repeat: "none", repeatUntil: null })}><X size={13} /></button>
        </div>
      )}
      {shows("remind") && (
        <div className="cal-card-row"><Bell size={14} aria-hidden="true" />
          <Pick label="Reminder" value={e.remind} options={REMINDERS}
            onChange={remind => { set({ remind }); if (remind !== null) p.onWantReminders(); }}>{REMINDERS.find(r => r.value === e.remind)?.label ?? "None"}</Pick>
          <button type="button" className="cal-icon cal-card-clear" aria-label="No reminder" onClick={() => hide("remind", { remind: null })}><X size={13} /></button>
        </div>
      )}
      {shows("place") && (
        <div className="cal-card-row"><MapPin size={14} aria-hidden="true" />
          <input type="text" value={e.location} placeholder="Where?" aria-label="Place" autoFocus={open.has("place") && !e.location}
            onChange={ev => set({ location: ev.target.value })} />
          <button type="button" className="cal-icon cal-card-clear" aria-label="No place" onClick={() => hide("place", { location: "" })}><X size={13} /></button>
        </div>
      )}
      {shows("notes") && (
        <textarea className="cal-card-notes" value={e.notes} placeholder="Notes" aria-label="Notes" rows={3} autoFocus={open.has("notes") && !e.notes}
          onChange={ev => set({ notes: ev.target.value })} />
      )}

      {extras.some(x => !shows(x.id)) && (
        <div className="cal-card-extras">
          {extras.filter(x => !shows(x.id)).map(({ id, label, Icon }) => (
            <button key={id} type="button" onClick={() => {
              reveal(id);
              if (id === "repeat") set({ repeat: "weekly" });
              if (id === "remind") { set({ remind: e.allDay ? 1440 : 10 }); p.onWantReminders(); }
              if (id === "days") set({ endDate: addDays(e.date, 1) });
            }}><Plus size={12} /><Icon size={13} />{label}</button>
          ))}
        </div>
      )}

      <footer className="cal-card-foot">
        {!p.isNew && (p.event.repeat !== "none" ? <DeleteRepeating onDelete={p.onDelete} /> : (
          <button type="button" className="cal-icon is-danger" aria-label="Delete" title="Delete" onClick={() => p.onDelete("all")}><Trash2 size={15} /></button>
        ))}
        <button type="button" className="cal-card-cancel" onClick={p.onClose}>Cancel</button>
        <button type="button" className="cal-primary" onClick={save} disabled={!p.isNew && !changed}>{p.isNew ? "Add" : "Save"}</button>
      </footer>
    </aside>
  );
}

function DeleteRepeating({ onDelete }: { onDelete: (scope: "one" | "all") => void }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="cal-delete-menu">
      <button type="button" className="cal-icon is-danger" aria-label="Delete" aria-expanded={open} title="Delete" onClick={() => setOpen(v => !v)}><Trash2 size={15} /></button>
      {open && (
        <span className="cal-delete-options" role="menu">
          <button type="button" role="menuitem" onClick={() => onDelete("one")}>Delete this one</button>
          <button type="button" role="menuitem" onClick={() => onDelete("all")}>Delete every repeat</button>
        </span>
      )}
    </span>
  );
}
