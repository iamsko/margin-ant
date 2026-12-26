import { usePaneKeys } from "../windows/paneScope";
// Calendar, planning boards and routines share a single vault document.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ChevronLeft, ChevronRight, Eye, EyeOff, SlidersHorizontal,
  Plus, Search, Trash2, X,
} from "lucide-react";
import { openItemWindow } from "../windows/itemWindows";
import { ensureNotificationPermission } from "../lib/reminders";
import {
  COLORS, MONTHS, addDays, addMonths, daysBetween, formatRange, fromKey, matchesSearch, monthGrid, nextStart,
  occurrencesBetween, parseQuickAdd, todayKey, weekDays,
  type CalEvent, type CalendarDocument, type CalendarPrefs, type ColorId, type Occurrence,
} from "./calendarModel";
import { useCalendarDocument } from "./calendarStore";
import { MonthView, WeekView, WeekCards, YearView, type NewDraft } from "./CalendarViews";
import { AgendaView } from "./AgendaView";
import { EventEditor } from "./EventEditor";
import { NowPanel } from "./NowPanel";
import { RoutineView } from "./RoutineView";
import { readRoutine } from "./routineModel";
import { useWeather } from "./useWeather";
import { WeatherSky } from "./WeatherSky";
import { WeatherSettings } from "./WeatherBits";
import { JournalView } from "./JournalView";
import "./calendar.css";
import "./planner.css";

type View = "week" | "month" | "year" | "agenda" | "routine";
const VIEWS: { id: View; label: string; key: string }[] = [
  { id: "week", label: "Week", key: "W" },
  { id: "month", label: "Month", key: "M" },
  { id: "year", label: "Year", key: "Y" },
  { id: "agenda", label: "Agenda", key: "A" },
  { id: "routine", label: "Routine", key: "R" },
];
const VIEW_KEY = "marginant.calendar.view";
/** Calendar shows events; Journal shows one page of writing per day. */
type Mode = "calendar" | "journal";
const MODE_KEY = "marginant.calendar.mode";

type Editing = { event: CalEvent; isNew: boolean; occurrence: string };
type Toast = { text: string; undo?: CalendarDocument; id: number };

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const stamp = () => new Date().toISOString();
const newId = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

export function CalendarRoom() {
  const ownsKeys = usePaneKeys();
  const { doc, update, status, error, flush } = useCalendarDocument();
  const [today, setToday] = useState(todayKey);
  const [view, setView] = useState<View>(() => {
    try { const v = localStorage.getItem(VIEW_KEY); return VIEWS.some(x => x.id === v) ? v as View : "month"; } catch { return "month"; }
  });
  const [timeline, setTimeline] = useState(() => {
    try { return localStorage.getItem("marginant.week.timeline") === "true"; } catch { return false; }
  });
  function showTimeline(value: boolean) {
    setTimeline(value);
    try { localStorage.setItem("marginant.week.timeline", String(value)); } catch { /* session only */ }
  }
  const isDated = view === "week" || view === "month" || view === "year";
  const [mode, setMode] = useState<Mode>(() => {
    try { return localStorage.getItem(MODE_KEY) === "journal" ? "journal" : "calendar"; } catch { return "calendar"; }
  });
  useEffect(() => { try { localStorage.setItem(MODE_KEY, mode); } catch { /* session only */ } }, [mode]);
  const [cursor, setCursor] = useState(today);
  const [selected, setSelected] = useState(today);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [nowOpen, setNowOpen] = useState(false);
  /** The event just added or saved, briefly highlighted so it is easy to find. */
  const [fresh, setFresh] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const searchBox = useRef<HTMLInputElement>(null);

  // Roll over to the new day at midnight.
  useEffect(() => { const t = window.setInterval(() => setToday(todayKey()), 60_000); return () => window.clearInterval(t); }, []);
  useEffect(() => { try { localStorage.setItem(VIEW_KEY, view); } catch { /* session only */ } }, [view]);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(cur => cur?.id === toast.id ? null : cur), 6000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const prefs = doc?.prefs;
  const sky = useWeather(doc?.prefs.weather ?? null, doc?.prefs.fahrenheit ?? false);

  // ---------- Full screen ----------
  const syncFullscreen = useCallback(async () => {
    try { setFullscreen(isTauri() ? await getCurrentWindow().isFullscreen() : !!document.fullscreenElement); } catch { /* not available */ }
  }, []);
  useEffect(() => {
    void syncFullscreen();
    const onResize = () => void syncFullscreen();
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
    };
  }, [syncFullscreen]);
  const toggleFullscreen = useCallback(async () => {
    try {
      if (isTauri()) { const w = getCurrentWindow(); const next = !(await w.isFullscreen()); await w.setFullscreen(next); setFullscreen(next); }
      else if (document.fullscreenElement) { await document.exitFullscreen(); setFullscreen(false); }
      else { await document.documentElement.requestFullscreen(); setFullscreen(true); }
    } catch (err) { setToast({ text: `Full screen is not available: ${String(err)}`, id: Date.now() }); }
  }, []);

  // ---------- What is shown ----------
  const hidden = useMemo(() => new Set(doc?.calendars.filter(c => c.hidden).map(c => c.id) ?? []), [doc?.calendars]);
  const colorById = useMemo(() => new Map(doc?.calendars.map(c => [c.id, c.color]) ?? []), [doc?.calendars]);
  const colorOf = useCallback((e: CalEvent): ColorId => e.color ?? colorById.get(e.calendarId) ?? "slate", [colorById]);

  const range = useMemo((): [string, string] => {
    const c = fromKey(cursor);
    const ws = prefs?.weekStart ?? 1;
    switch (view) {
      case "week": { const w = weekDays(cursor, ws); return [w[0], w[6]]; }
      case "month": { const g = monthGrid(c.getFullYear(), c.getMonth(), ws); return [g[0], g[41]]; }
      case "year": return [`${c.getFullYear()}-01-01`, `${c.getFullYear()}-12-31`];
      case "agenda":
      case "routine": return [cursor, cursor];
    }
  }, [cursor, view, prefs?.weekStart]);

  const occ = useMemo(() => {
    if (!doc || !isDated) return new Map<string, Occurrence[]>();
    const days = occurrencesBetween(doc.events.filter(e => !hidden.has(e.calendarId)), range[0], range[1]);
    if (!doc.prefs.showDone) for (const [day, list] of days) days.set(day, list.filter(o => !o.done));
    return days;
  }, [doc, hidden, range, isDated]);

  // ---------- Changes ----------
  const remember = (text: string) => { if (doc) setToast({ text, undo: doc, id: Date.now() }); };

  const openNew = useCallback((draft: NewDraft) => {
    if (!doc) return;
    const visible = doc.calendars.find(c => !c.hidden) ?? doc.calendars[0];
    const event: CalEvent = {
      id: newId(), kind: draft.kind, title: "", date: draft.date, endDate: draft.endDate ?? draft.date, allDay: draft.allDay,
      start: draft.allDay ? null : draft.start ?? 9 * 60, end: draft.allDay || draft.kind === "reminder" ? null : draft.end ?? (draft.start ?? 9 * 60) + 60,
      calendarId: visible.id, notes: "", location: "", repeat: "none", repeatUntil: null, remind: null,
      done: false, doneDates: [], skipDates: [], createdAt: stamp(), updatedAt: stamp(),
    };
    setSelected(draft.date);
    setEditing({ event, isNew: true, occurrence: draft.date });
  }, [doc]);

  const openOccurrence = useCallback((o: Occurrence) => {
    setSelected(o.date);
    setEditing({ event: o.event, isNew: false, occurrence: o.startDate });
  }, []);

  function saveEvent(event: CalEvent) {
    const next = { ...event, updatedAt: stamp() };
    update(d => ({ ...d, events: editing?.isNew ? [...d.events, next] : d.events.map(e => e.id === next.id ? next : e) }));
    setEditing(null);
    if (next.remind !== null && editing?.event.remind == null) void requestAlerts();
    reveal(next);
  }
  async function requestAlerts() {
    if (!await ensureNotificationPermission()) {
      setToast({ text: "Saved. Enable notifications for Margin Ant in Windows to receive alerts.", id: Date.now() });
    }
  }
  /** Brings an event into view and makes it glow for a moment. */
  function reveal(event: CalEvent) {
    if (view === "month" ? event.date.slice(0, 7) !== cursor.slice(0, 7) : event.date < range[0] || event.date > range[1]) setCursor(event.date);
    setSelected(event.date);
    setFresh(event.id);
  }
  useEffect(() => {
    if (!fresh) return;
    const t = window.setTimeout(() => setFresh(null), 2400);
    return () => window.clearTimeout(t);
  }, [fresh]);

  const moveOccurrence = useCallback((o: Occurrence, day: string, start?: number | null, end?: number | null) => {
    const newStart = addDays(o.startDate, daysBetween(o.date, day));
    const span = daysBetween(o.event.date, o.event.endDate);
    const timed = start !== undefined && start !== null;
    const moved = (e: CalEvent): CalEvent => ({
      ...e, date: newStart, endDate: addDays(newStart, span), updatedAt: stamp(),
      ...(timed ? { allDay: false, start, end: end ?? start + 60 } : {}),
    });
    if (newStart === o.startDate && (!timed || (start === o.event.start && end === o.event.end))) return;
    update(d => ({
      ...d,
      events: o.event.repeat === "none"
        ? d.events.map(e => e.id === o.event.id ? moved(e) : e)
        // Moving one repeat moves only that one: it becomes its own event.
        : [...d.events.map(e => e.id === o.event.id ? { ...e, skipDates: [...e.skipDates, o.startDate] } : e),
          moved({ ...o.event, id: newId(), repeat: "none", repeatUntil: null, skipDates: [], doneDates: [], done: o.done, createdAt: stamp() })],
    }));
  }, [update]);

  const toggleDone = useCallback((o: { event: CalEvent; startDate: string }) => {
    update(d => ({
      ...d,
      events: d.events.map(e => {
        if (e.id !== o.event.id) return e;
        if (e.repeat === "none") return { ...e, done: !e.done, updatedAt: stamp() };
        const has = e.doneDates.includes(o.startDate);
        return { ...e, doneDates: has ? e.doneDates.filter(x => x !== o.startDate) : [...e.doneDates, o.startDate], updatedAt: stamp() };
      }),
    }));
  }, [update]);

  function deleteEditing(scope: "one" | "all") {
    if (!editing) return;
    const { event, occurrence } = editing;
    remember(scope === "one" ? `Removed “${event.title}” on ${fromKey(occurrence).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : `Deleted “${event.title}”`);
    update(d => ({
      ...d,
      events: scope === "all" ? d.events.filter(e => e.id !== event.id)
        : d.events.map(e => e.id === event.id ? { ...e, skipDates: [...e.skipDates, occurrence] } : e),
    }));
    setEditing(null);
  }

  // ---------- Navigation ----------
  const step = useCallback((dir: 1 | -1) => {
    const next = view === "week" ? addDays(cursor, 7 * dir) : addMonths(cursor, view === "year" ? 12 * dir : dir);
    setCursor(next);
    setSelected(next);
  }, [cursor, view]);
  const goToday = useCallback(() => { setCursor(today); setSelected(today); }, [today]);
  const openWeek = useCallback((day: string) => { setCursor(day); setSelected(day); setView("week"); }, []);
  const selectDay = useCallback((day: string) => { setSelected(day); }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!ownsKeys(e)) return;
      if (e.key === "Escape" && (e.target as HTMLElement)?.closest?.(".routine-dashboard")) return;
      if ((e.target as HTMLElement)?.closest?.(".cal-peek")) return;
      // The Journal has its own keys; only Esc, to close the options, is shared.
      if (mode === "journal" && e.key !== "Escape") return;
      if (editing || nowOpen || typing(e.target) || e.altKey || document.querySelector("dialog[open]")) return;
      const k = e.key.toLowerCase();
      if (isDated && (e.ctrlKey || e.metaKey) && k === "f") { e.preventDefault(); e.stopPropagation(); searchBox.current?.focus(); return; }
      if (e.ctrlKey || e.metaKey) return;
      if (!isDated && /^(arrow\w+|j|k|t|n|enter|delete|backspace|\/)$/.test(k)) return;
      const picked = VIEWS.find(v => v.key.toLowerCase() === k);
      if (picked) { e.preventDefault(); e.stopPropagation(); if (picked.id === "week") setCursor(selected); setView(picked.id); return; }
      const actions: Record<string, () => void> = {
        t: goToday, arrowleft: () => step(-1), arrowright: () => step(1), j: () => step(1), k: () => step(-1),
        n: () => openNew({ date: selected, allDay: true, kind: "reminder" }),
        "/": () => searchBox.current?.focus(), f: () => void toggleFullscreen(), f11: () => void toggleFullscreen(),
        o: () => setNowOpen(v => !v),
        escape: () => { setSettingsOpen(false); setNowOpen(false); },
      };
      const run = actions[k];
      if (run) { e.preventDefault(); e.stopPropagation(); run(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [mode, editing, nowOpen, goToday, step, openNew, selected, view, toggleFullscreen]);

  if (!doc || !prefs) {
    return <main className="calendar-room" data-library-room="calendar"><p className="cal-loading">{error || "Opening your calendar…"}</p></main>;
  }

  const c = fromKey(cursor);
  const title = view === "month" ? <><strong>{MONTHS[c.getMonth()]}</strong> {c.getFullYear()}</>
    : view === "year" ? <strong>{c.getFullYear()}</strong>
    : (() => {
      const w = weekDays(cursor, prefs.weekStart);
      const a = fromKey(w[0]), b = fromKey(w[6]);
      const fmt = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
      return <><strong>{fmt(a)}{a.getFullYear() !== b.getFullYear() && " " + a.getFullYear()} – {a.getMonth() === b.getMonth() ? b.getDate() : fmt(b)}</strong> {b.getFullYear()}</>;
    })();
  const atToday = selected === today && range[0] <= today && today <= range[1];

  const dates = (
      <div className="cal-dates">
        <h1 className="cal-title" aria-live="polite">{title}</h1>
        {view === "week" && <div className="cal-week-mode" role="group" aria-label="Week layout">
          <button type="button" aria-pressed={!timeline} onClick={() => showTimeline(false)}>Cards</button>
          <button type="button" aria-pressed={timeline} onClick={() => showTimeline(true)}>Timeline</button>
        </div>}
        {!atToday && <button type="button" className="cal-today-btn" onClick={goToday} title="Today (T)">Today</button>}
        <button type="button" className="cal-icon" aria-label="Previous" title="Previous (←)" onClick={() => step(-1)}><ChevronLeft size={17} /></button>
        <button type="button" className="cal-icon" aria-label="Next" title="Next (→)" onClick={() => step(1)}><ChevronRight size={17} /></button>
      </div>
  );

  const viewProps = {
    occ, prefs, today, cursor, selected, colorOf, fresh, onSelectDay: selectDay, onOpenWeek: openWeek, onNew: openNew,
    onOpen: openOccurrence, onMove: moveOccurrence, onToggleDone: toggleDone,
  };
  const editingDone = editing ? (editing.event.repeat === "none" ? editing.event.done : editing.event.doneDates.includes(editing.occurrence)) : false;

  return (
    <main className="calendar-room" data-library-room="calendar" aria-label="Calendar" data-view={mode === "journal" ? "journal" : view} data-mode={mode} data-editing={!!editing} data-fullscreen={fullscreen} data-sky={prefs.skyOn || undefined}>
      {prefs.skyOn && <WeatherSky kind={sky.kind} time={sky.time} />}
      <header className="cal-top">
        <div className="cal-top-left">
          <div className="cal-seg cal-mode" role="group" aria-label="Calendar or journal">
            {(["calendar", "journal"] as const).map(m => (
              <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}>{m === "calendar" ? "Calendar" : "Journal"}</button>
            ))}
          </div>
        </div>
        {mode === "calendar" && <nav className="cal-tabs" aria-label="View">
          {VIEWS.map(v => <button key={v.id} type="button" aria-current={v.id === view ? "page" : undefined} title={`${v.label} (${v.key})`} onClick={() => { if (v.id === "week" && view !== "week") setCursor(selected); setView(v.id); }}>{v.label}</button>)}
        </nav>}
        <div className="cal-top-right">
          {mode === "calendar" && isDated && <SearchBar input={searchBox} doc={doc} today={today} hour24={prefs.hour24} colorOf={colorOf}
            onOpen={(event, day) => { setCursor(day); setSelected(day); setEditing({ event, isNew: false, occurrence: day }); }}
            onCreate={draft => {
              const visible = doc.calendars.find(x => !x.hidden) ?? doc.calendars[0];
              const event: CalEvent = { ...draft, id: newId(), calendarId: visible.id, notes: "", location: "", repeatUntil: null, remind: draft.kind && !draft.allDay ? 0 : null,
                done: false, doneDates: [], skipDates: [], createdAt: stamp(), updatedAt: stamp() };
              remember(`Added “${event.title}” · ${fromKey(event.date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}${event.allDay ? "" : `, ${formatRange(event, prefs.hour24)}`}`);
              update(d => ({ ...d, events: [...d.events, event] }));
              if (event.remind !== null) void requestAlerts();
              reveal(event);
            }} />}
          {mode === "calendar" && isDated && <button type="button" className="cal-new-event" aria-label="New reminder" title="New reminder or event (N)"
            onClick={() => openNew({ date: selected, allDay: true, kind: "reminder" })}><Plus size={15} /><span>New reminder</span></button>}
          {status === "error" && <button type="button" className="cal-retry" title={error} onClick={() => void flush()}>Retry save</button>}
          <button type="button" className="cal-icon" aria-label="Calendar options" aria-expanded={settingsOpen} title="Calendar options"
            onClick={() => setSettingsOpen(v => !v)}><SlidersHorizontal size={16} /></button>
        </div>
      </header>

      {mode === "journal" ? <section className="cal-stage" data-view="journal" key="journal"><JournalView today={today} weekStart={prefs.weekStart} /></section> :
      <section className="cal-stage" data-view={view} key={view}>
        {isDated && <div className="cal-sheet">
          {dates}
          {view === "month" && <MonthView {...viewProps} />}
          {view === "week" && (timeline
            ? <WeekView {...viewProps} days={weekDays(cursor, prefs.weekStart)} />
            : <WeekCards {...viewProps} days={weekDays(cursor, prefs.weekStart)} />)}
          {view === "year" && <YearView {...viewProps} onOpenMonth={day => { setCursor(day); setSelected(day); setView("month"); }} />}
        </div>}
        {view === "agenda" && <AgendaView agenda={doc.agenda} onChange={agenda => update(d => ({ ...d, agenda }))} />}
        {view === "routine" && <RoutineView routine={doc.routine ?? readRoutine(null)} shelf={doc.routineShelf ?? []} hour24={prefs.hour24}
          onChange={routine => update(d => ({ ...d, routine }))}
          onShelf={(routine, routineShelf) => update(d => ({ ...d, routine, routineShelf }))} />}
      </section>}

      {editing && (
        <>
          <div className="cal-scrim" onPointerDown={() => setEditing(null)} />
          <EventEditor event={editing.event} isNew={editing.isNew} occurrence={editing.occurrence} calendars={doc.calendars}
            hour24={prefs.hour24} done={editingDone} onSave={saveEvent} onClose={() => setEditing(null)} onDelete={deleteEditing}
            onToggleDone={() => { toggleDone({ event: editing.event, startDate: editing.occurrence }); setEditing(null); }} />
        </>
      )}

      {nowOpen && <NowPanel weather={sky.weather} doc={doc} today={today} hour24={prefs.hour24} weekStart={prefs.weekStart} colorOf={colorOf}
        onClose={() => setNowOpen(false)}
        onOpen={(event, day) => { setNowOpen(false); setCursor(day); setSelected(day); setEditing({ event, isNew: false, occurrence: day }); }} />}

      {settingsOpen && <SettingsPanel doc={doc} update={update} fullscreen={fullscreen}
        onNow={() => { setSettingsOpen(false); setNowOpen(true); }} onFullscreen={() => { setSettingsOpen(false); void toggleFullscreen(); }} onClose={() => setSettingsOpen(false)} />}

      {toast && (
        <div className="cal-toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && <button type="button" onClick={() => { const snapshot = toast.undo!; update(d => ({ ...d, events: snapshot.events })); setToast(null); }}>Undo</button>}
          <button type="button" className="cal-icon" aria-label="Dismiss" onClick={() => setToast(null)}><X size={13} /></button>
        </div>
      )}
    </main>
  );
}

// ---------- Search and quick add ----------

function SearchBar({ input, doc, today, hour24, colorOf, onOpen, onCreate }: {
  input: React.RefObject<HTMLInputElement | null>; doc: CalendarDocument; today: string; hour24: boolean; colorOf: (e: CalEvent) => ColorId;
  onOpen: (event: CalEvent, day: string) => void;
  onCreate: (draft: ReturnType<typeof parseQuickAdd> & { kind?: "reminder" }) => void;
}) {
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [active, setActive] = useState(0);
  const q = query.trim();
  const results = useMemo(() => !q ? [] : doc.events.filter(e => matchesSearch(e, q))
    .map(e => ({ e, day: nextStart(e, today) ?? e.date }))
    .sort((a, b) => Math.abs(daysBetween(today, a.day)) - Math.abs(daysBetween(today, b.day))).slice(0, 7), [doc.events, q, today]);
  const draft = q ? parseQuickAdd(q, today) : null;
  const quickReminder = !/\d\s*(?:am|pm)?\s*(?:-|–|to)\s*\d/i.test(q);
  const items = [...results.map(r => ({ kind: "event" as const, ...r })), ...(draft ? [{ kind: "create" as const, draft }] : [])];
  const open = focused && !!q;
  useEffect(() => setActive(0), [q]);

  function choose(i: number) {
    const item = items[i];
    if (!item) return;
    if (item.kind === "create") onCreate(quickReminder ? { ...item.draft, kind: "reminder", end: null } : item.draft); else onOpen(item.e, item.day);
    setQuery(""); input.current?.blur();
  }

  return (
    <div className="cal-search" data-open={open} data-filled={!!q || undefined} title="Search, or add like “Lunch with Mia tomorrow 1pm” (/)" onClick={() => input.current?.focus()}>
      <Search size={15} aria-hidden="true" />
      <input ref={input} type="text" value={query} placeholder="Search or add"
        aria-label="Search events or add one" role="combobox" aria-expanded={open} aria-autocomplete="list"
        onChange={e => setQuery(e.target.value)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onKeyDown={e => {
          e.stopPropagation();
          if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(items.length - 1, a + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive(a => Math.max(0, a - 1)); }
          else if (e.key === "Enter") { e.preventDefault(); choose(e.shiftKey && draft ? items.length - 1 : active); }
          else if (e.key === "Escape") { setQuery(""); input.current?.blur(); }
        }} />
      {open && (
        <div className="cal-search-list" role="listbox" onPointerDown={e => e.preventDefault()}>
          {items.map((item, i) => item.kind === "event" ? (
            <button type="button" role="option" key={item.e.id} aria-selected={i === active} data-color={colorOf(item.e)}
              onPointerEnter={() => setActive(i)} onClick={() => choose(i)}>
              <i />
              <span className="cal-search-title">{item.e.title}</span>
              <span className="cal-search-when">{fromKey(item.day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })} · {formatRange(item.e, hour24)}</span>
            </button>
          ) : (
            <button type="button" role="option" key="create" className="cal-search-create" aria-selected={i === active}
              onPointerEnter={() => setActive(i)} onClick={() => choose(i)}>
              <Plus size={14} />
              <span className="cal-search-title">{quickReminder ? "Remind me" : "Add event"} · {item.draft.title}</span>
              <span className="cal-search-when">
                {fromKey(item.draft.date).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}
                {item.draft.allDay ? "" : " · " + formatRange({ ...item.draft, end: quickReminder ? null : item.draft.end } as CalEvent, hour24)}
                {item.draft.repeat !== "none" ? ` · repeats ${item.draft.repeat}` : ""}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- Settings ----------

function SettingsPanel({ doc, update, fullscreen, onNow, onFullscreen, onClose }: {
  doc: CalendarDocument; update: (f: (d: CalendarDocument) => CalendarDocument) => void; fullscreen: boolean;
  onNow: () => void; onFullscreen: () => void; onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!panel.current?.contains(t) && !t.closest('[aria-label="Calendar options"]')) onClose();
    };
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [onClose]);
  const prefs = doc.prefs;
  const setPrefs = (patch: Partial<CalendarPrefs>) => update(d => ({ ...d, prefs: { ...d.prefs, ...patch } }));
  const setCal = (id: string, patch: Partial<CalendarDocument["calendars"][number]>) =>
    update(d => ({ ...d, calendars: d.calendars.map(c => c.id === id ? { ...c, ...patch } : c) }));

  return (
    <div className="cal-settings" ref={panel} role="dialog" aria-label="Calendar options">
      {!new URLSearchParams(location.search).has("item") &&
        <button type="button" className="cal-settings-row" onClick={() => { onClose(); void openItemWindow("room", "calendar", "Calendar"); }}>
          <span>Open Calendar in a new window</span>
        </button>}
      <button type="button" className="cal-settings-row" onClick={onNow}><span>Now and countdowns</span><kbd>O</kbd></button>
      <button type="button" className="cal-settings-row" onClick={onFullscreen}><span>{fullscreen ? "Leave full screen" : "Full screen"}</span><kbd>F</kbd></button>
      <label className="cal-settings-row">
        <span>Show finished events</span>
        <input type="checkbox" className="cal-switch-input" checked={prefs.showDone} onChange={e => setPrefs({ showDone: e.target.checked })} />
      </label>
      <label className="cal-settings-row">
        <span>Compact month</span>
        <input type="checkbox" className="cal-switch-input" checked={prefs.density === "compact"} onChange={e => setPrefs({ density: e.target.checked ? "compact" : "grid" })} />
      </label>
      <div className="cal-settings-row">
        <span>Week starts on</span>
        <div className="cal-seg">
          {([1, 0] as const).map(v => <button key={v} type="button" aria-pressed={prefs.weekStart === v} onClick={() => setPrefs({ weekStart: v })}>{v ? "Monday" : "Sunday"}</button>)}
        </div>
      </div>
      <div className="cal-settings-row">
        <span>Clock</span>
        <div className="cal-seg">
          <button type="button" aria-pressed={!prefs.hour24} onClick={() => setPrefs({ hour24: false })}>1:30pm</button>
          <button type="button" aria-pressed={prefs.hour24} onClick={() => setPrefs({ hour24: true })}>13:30</button>
        </div>
      </div>
      <label className="cal-settings-row">
        <span>Week numbers</span>
        <input type="checkbox" className="cal-switch-input" checked={prefs.weekNumbers} onChange={e => setPrefs({ weekNumbers: e.target.checked })} />
      </label>

      <h2>Calendars</h2>
      <ul className="cal-settings-cals">
        {doc.calendars.map(cal => (
          <li key={cal.id} data-color={cal.color}>
            <button type="button" className="cal-icon cal-eye" aria-pressed={!cal.hidden} aria-label={`${cal.hidden ? "Show" : "Hide"} ${cal.name}`} title={cal.hidden ? "Show" : "Hide"}
              onClick={() => setCal(cal.id, { hidden: !cal.hidden })}>{cal.hidden ? <EyeOff size={14} /> : <Eye size={14} />}</button>
            <input type="text" value={cal.name} aria-label="Calendar name" onChange={e => setCal(cal.id, { name: e.target.value })} />
            <div className="cal-swatches" role="radiogroup" aria-label={`${cal.name} colour`}>
              {COLORS.map(col => <button key={col.id} type="button" role="radio" data-color={col.id} aria-checked={cal.color === col.id}
                aria-label={col.name} title={col.name} onClick={() => setCal(cal.id, { color: col.id })} />)}
            </div>
            <button type="button" className="cal-icon is-danger" aria-label={`Delete ${cal.name}`} title="Delete calendar (its events move to the first calendar)"
              disabled={doc.calendars.length < 2}
              onClick={() => update(d => {
                const rest = d.calendars.filter(c => c.id !== cal.id);
                return { ...d, calendars: rest, events: d.events.map(e => e.calendarId === cal.id ? { ...e, calendarId: rest[0].id } : e) };
              })}><Trash2 size={14} /></button>
          </li>
        ))}
      </ul>
      <button type="button" className="cal-add-cal" onClick={() => update(d => ({
        ...d, calendars: [...d.calendars, { id: newId(), name: "New calendar", color: COLORS[d.calendars.length % COLORS.length].id }],
      }))}><Plus size={14} /> Add calendar</button>

      <h2>Weather</h2>
      <WeatherSettings place={prefs.weather} fahrenheit={prefs.fahrenheit} sky={!!prefs.skyOn}
        onPlace={weather => setPrefs({ weather })} onUnit={fahrenheit => setPrefs({ fahrenheit })} onSky={skyOn => setPrefs({ skyOn })} />
    </div>
  );
}
