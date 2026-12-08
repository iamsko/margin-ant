// The Focus room: a calm full-screen timer with research-based rhythms, today's calendar,
// pinned notes and a place to park stray thoughts. Made to sit on a screen all day.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { isPermissionGranted, sendNotification } from "@tauri-apps/plugin-notification";
import { Maximize2, PanelLeft, StickyNote, Minimize2, Pause, Pin, PinOff, Play, Plus, RotateCcw, Search, SkipForward, SlidersHorizontal, Volume2, VolumeX, X } from "lucide-react";
import { LibraryRoomSwitch, type LibraryRoom } from "../components/LibraryRoomSwitch";
import { ensureNotificationPermission } from "../lib/reminders";
import { getNote, listAllNotes } from "../lib/api";
import type { NoteSummary } from "../types";
import { addDays, formatRange, occurrencesBetween, todayKey, type CalendarDocument } from "../calendar/calendarModel";
import { loadCalendar } from "../calendar/calendarStore";
import { minutesText, rhythmFor, routineMoment } from "../calendar/routineNow";
import { useWeather } from "../calendar/useWeather";
import { WeatherIcon, degrees } from "../calendar/WeatherBits";
import { describe } from "../calendar/weather";
import {
  PRESETS, addMinutes, advance, dayKey, elapsed, isOpen, pause, phaseOf, planFor, presetById, remaining, resume, startRun,
  streak, todayStats, type Phase, type Preset, type Run,
} from "./focusModel";
import { useFocusState, type Accent, type FocusState } from "./focusStore";
import { FACES, TimerFace } from "./TimerFaces";
import { Stickies, newSticky } from "./Stickies";
import { useStickies } from "./stickyStore";
import { TodoList } from "./TodoList";
import "./focus.css";

/** Whether the day and pinned notes show beside the timer. */
const DETAILS_KEY = "marginant.focus.details";
function readDetails() { try { return localStorage.getItem(DETAILS_KEY) === "1"; } catch { return false; } }

const ACCENTS: Accent[] = ["white", "blue", "amber", "green", "red"];
const BREAK_IDEAS = [
  "Stand up and stretch your back and shoulders.",
  "Drink a glass of water.",
  "Look out of a window at something far away.",
  "Walk around for a minute or two.",
  "Close your eyes and take five slow breaths.",
  "Step away from screens. Your phone too.",
];
const MIN = 60_000;

/** A short, soft two-note chime, made in the browser so there is no sound file. */
function chime() {
  try {
    const ctx = new AudioContext();
    [659.25, 987.77].forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine"; o.frequency.value = f;
      const t = ctx.currentTime + i * 0.18;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.16, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 1.7);
    });
    window.setTimeout(() => void ctx.close(), 2200);
  } catch { /* no sound available */ }
}
async function notify(title: string, body: string) {
  try { if (await isPermissionGranted()) sendNotification({ title, body }); } catch { /* not available */ }
}
const phaseName = (p: Phase) => p.kind === "focus" ? "Focus" : p.kind === "long" ? "Long break" : "Break";
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function FocusRoom({ rooms, onNavigate }: { rooms: readonly LibraryRoom[]; onNavigate: (room: LibraryRoom, direction: number) => void }) {
  const [state, setState] = useFocusState();
  const [stickies, updateStickies] = useStickies();
  const set = useCallback((patch: Partial<FocusState> | ((s: FocusState) => Partial<FocusState>)) =>
    setState(s => ({ ...s, ...(typeof patch === "function" ? patch(s) : patch) })), [setState]);
  const [now, setNow] = useState(() => Date.now());
  const [intention, setIntention] = useState(() => {
    if (state.run?.intention) return state.run.intention;
    // Handed over by the Skill Tree.
    try { return localStorage.getItem("marginant.focus.intention") ?? ""; } catch { return ""; }
  });
  useEffect(() => { try { localStorage.removeItem("marginant.focus.intention"); } catch { /* nothing to clear */ } }, []);
  const [sheet, setSheet] = useState<"rhythm" | "settings" | null>(null);
  const [eyeNudge, setEyeNudge] = useState(false);
  const [idle, setIdle] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const roomRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLElement>(null);
  /** 0 shows the timer, 1 the to-do list. */
  const [page, setPage] = useState(0);
  const [pull, setPull] = useState<{ dx: number; held: boolean } | null>(null);

  /** Press and hold, then drag sideways to slide between the timer and the to-do list. */
  function grab(e: React.PointerEvent<HTMLElement>) {
    if (e.button !== 0 || (e.target as Element).closest("button, input, textarea, a, .todo")) return;
    const x0 = e.clientX, y0 = e.clientY;
    let held = false, dx = 0;
    const hold = window.setTimeout(() => { held = true; setPull({ dx: 0, held: true }); }, 170);
    const move = (ev: PointerEvent) => {
      dx = ev.clientX - x0;
      if (!held) { if (Math.hypot(dx, ev.clientY - y0) > 8) window.clearTimeout(hold); return; }
      // Resist pulling past either end.
      const toward = page === 0 ? Math.min(0, dx) : Math.max(0, dx);
      const away = dx - toward;
      setPull({ dx: toward + away * 0.2, held: true });
    };
    const up = () => {
      window.clearTimeout(hold);
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
      const width = stageRef.current?.clientWidth ?? 800;
      if (held && Math.abs(dx) > width * 0.16) setPage(p => dx < 0 ? Math.min(1, p + 1) : Math.max(0, p - 1));
      setPull(null);
    };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  }

  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 250); return () => window.clearInterval(t); }, []);

  const run = state.run;
  const preset = presetById(state.presetId);
  const custom = state.presetId === "custom";
  const plan = useMemo(() => custom ? planFor({ ...state.custom }) : planFor(preset), [custom, preset, state.custom]);
  const phase = run ? phaseOf(run) : plan[0];
  const left = run ? remaining(run, now) : phase.minutes * MIN;
  const running = !!run && run.since !== null;
  const progress = run && phase.minutes ? Math.min(1, elapsed(run, now) / (phase.minutes * MIN)) : 0;

  // ---------- Timer ----------
  const logFocus = useCallback((r: Run, at: number, minutes: number) => {
    if (minutes < 1) return;
    set(s => ({ log: [...s.log, { day: dayKey(at), minutes, intention: r.intention, presetId: r.presetId, endedAt: at }] }));
  }, [set]);

  const finishPhase = useCallback((r: Run, at: number, early = false) => {
    const p = phaseOf(r);
    if (p.kind === "focus") {
      const worked = early || !p.minutes ? elapsed(r, at) / MIN : p.minutes;
      if (!early || worked >= 5 || !p.minutes) logFocus(r, at, Math.round(worked));
    }
    const next = advance(r, at);
    set({ run: next });
    if (!early) {
      if (state.sound) chime();
      if (next) {
        const np = phaseOf(next);
        void notify(np.kind === "focus" ? "Break is over" : "Time for a break", np.kind === "focus" ? "Ready for the next focus round when you are." : `${phaseName(np)}: ${np.minutes} minutes.`);
      } else void notify("Session complete", "Nice work. That was the whole plan.");
    }
  }, [logFocus, set, state.sound]);

  useEffect(() => {
    if (run && run.since !== null && phase.minutes && left <= 0) finishPhase(run, Date.now());
  }, [run, phase.minutes, left, finishPhase]);

  // A gentle 20-20-20 reminder: every 20 minutes of focus, look 20 feet away for 20 seconds.
  const eyeSlot = run && running && phase.kind === "focus" ? Math.floor(elapsed(run, now) / (20 * MIN)) : 0;
  const lastEye = useRef(0);
  useEffect(() => {
    if (!state.eyeBreaks || eyeSlot <= lastEye.current) { lastEye.current = Math.min(lastEye.current, eyeSlot); return; }
    lastEye.current = eyeSlot;
    setEyeNudge(true);
    const t = window.setTimeout(() => setEyeNudge(false), 20_000);
    return () => window.clearTimeout(t);
  }, [eyeSlot, state.eyeBreaks]);

  function addSticky() {
    const r = roomRef.current?.getBoundingClientRect();
    if (r) updateStickies(list => [...list, newSticky(list, r)]);
  }

  function start() {
    void ensureNotificationPermission();
    if (!run) set({ run: startRun(state.presetId, plan, intention.trim(), Date.now()) });
    else set({ run: resume(run, Date.now()) });
  }
  const toggle = () => { if (running && run) set({ run: pause(run, Date.now()) }); else start(); };
  const skip = () => { if (run) finishPhase(run, Date.now(), true); };
  const reset = () => { if (run && phase.kind === "focus") { const w = elapsed(run, Date.now()) / MIN; if (w >= 5) logFocus(run, Date.now(), Math.round(w)); } set({ run: null }); };

  // ---------- Full screen and quiet mode ----------
  const toggleFullscreen = useCallback(async () => {
    try {
      if (isTauri()) { const w = getCurrentWindow(); const next = !(await w.isFullscreen()); await w.setFullscreen(next); setFullscreen(next); }
      else if (document.fullscreenElement) { await document.exitFullscreen(); setFullscreen(false); }
      else { await document.documentElement.requestFullscreen(); setFullscreen(true); }
    } catch { /* not available */ }
  }, []);
  useEffect(() => () => {
    if (isTauri()) void getCurrentWindow().setFullscreen(false).catch(() => undefined);
    else if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, []);
  useEffect(() => {
    let t = 0;
    const wake = () => { setIdle(false); window.clearTimeout(t); t = window.setTimeout(() => setIdle(true), 4000); };
    wake();
    window.addEventListener("pointermove", wake); window.addEventListener("keydown", wake);
    return () => { window.clearTimeout(t); window.removeEventListener("pointermove", wake); window.removeEventListener("keydown", wake); };
  }, []);

  // The screen is just the timer until the day and notes are asked for.
  const [details, setDetails] = useState(readDetails);
  const toggleDetails = () => setDetails(v => {
    try { localStorage.setItem(DETAILS_KEY, v ? "0" : "1"); } catch { /* not remembered */ }
    return !v;
  });

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (typing(e.target) || e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]")) return;
      const k = e.key.toLowerCase();
      const actions: Record<string, () => void> = {
        " ": toggle, t: () => setPage(p => 1 - p), n: addSticky, d: toggleDetails, f: () => void toggleFullscreen(), s: skip, r: reset, escape: () => setSheet(null),
        "+": () => run && set({ run: addMinutes(run, 5) }), "=": () => run && set({ run: addMinutes(run, 5) }),
      };
      const act = actions[k];
      if (act) { e.preventDefault(); e.stopPropagation(); act(); }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });

  // ---------- Today ----------
  const [calendar, setCalendar] = useState<CalendarDocument | null>(null);
  useEffect(() => { void loadCalendar().then(setCalendar).catch(() => undefined); }, []);
  const weather = useWeather(calendar?.prefs.weather ?? null, calendar?.prefs.fahrenheit ?? false);
  const today = todayKey(new Date(now));
  const agenda = useMemo(() => {
    if (!calendar) return [];
    const shown = calendar.events.filter(e => !calendar.calendars.find(c => c.id === e.calendarId)?.hidden);
    return occurrencesBetween(shown, today, addDays(today, 1)).get(today) ?? [];
  }, [calendar, today]);
  const stats = todayStats(state.log, now);
  const days = streak(state.log, now);
  const hour24 = calendar?.prefs.hour24 ?? false;
  const nowMin = new Date(now).getHours() * 60 + new Date(now).getMinutes();
  const moment = routineMoment(calendar?.routine, new Date(now), hour24);
  const blockRhythm = moment.now ? rhythmFor(moment.now.block, calendar?.routine?.categories.find(c => c.id === moment.now!.block.category)?.name ?? "") : null;

  const label = run ? `${phaseName(phase)}${phase.kind === "focus" && run.phases.filter(p => p.kind === "focus").length > 1
    ? ` · round ${run.phases.slice(0, run.index + 1).filter(p => p.kind === "focus").length} of ${run.phases.filter(p => p.kind === "focus").length}` : ""}`
    : custom ? `Custom · ${state.custom.focus} / ${state.custom.rest}` : preset.name;
  const breakIdea = BREAK_IDEAS[(run?.index ?? 0) % BREAK_IDEAS.length];

  return (
    <main ref={roomRef} className="focus-room" data-library-room="focus" data-accent={state.accent} data-phase={phase.kind} data-running={running || undefined} data-run={!!run || undefined} data-details={details || undefined}
      data-idle={(idle && running) || undefined} aria-label="Focus">
      <header className="focus-top">
        <LibraryRoomSwitch room="focus" rooms={rooms} onSelect={(next, dir) => onNavigate(next, dir)} />
        <div className="focus-top-right">
          <button type="button" className="focus-icon" aria-label="Today and notes" aria-pressed={details} title="Today and notes (D)" onClick={toggleDetails}><PanelLeft size={16} /></button>
          <button type="button" className="focus-icon" aria-label="New sticky note" title="New sticky note (N)" onClick={addSticky}><StickyNote size={16} /></button>
          <button type="button" className="focus-icon" aria-label="Focus settings" onClick={() => setSheet(sheet === "settings" ? null : "settings")}><SlidersHorizontal size={16} /></button>
          <button type="button" className="focus-icon" aria-label={fullscreen ? "Leave full screen" : "Full screen"} title="Full screen (F)" onClick={() => void toggleFullscreen()}>
            {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        </div>
      </header>

      <aside className="focus-side focus-left" aria-label="Today">
        <div className="focus-today">
          <strong>{new Date(now).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit", hour12: !hour24 })}</strong>
          <span>{new Date(now).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</span>
          {weather.weather && <span className="focus-weather"><WeatherIcon kind={weather.weather.kind} day={weather.weather.isDay} size={14} />{degrees(weather.weather.temp)} {describe(weather.weather)}</span>}
        </div>

        <section className="focus-block">
          <h2>Focus today</h2>
          <div className="focus-goal"><b style={{ transform: `scaleX(${Math.min(1, stats.minutes / state.goalMinutes)})` }} /></div>
          <p className="focus-goal-text"><strong>{Math.floor(stats.minutes / 60)}h {stats.minutes % 60}m</strong> of {state.goalMinutes / 60}h
            <span>{stats.sessions} session{stats.sessions === 1 ? "" : "s"}{days > 1 ? ` · ${days} day streak` : ""}</span></p>
        </section>

        {(moment.now || moment.next) && (
          <section className="focus-block">
            <h2>Your routine</h2>
            {moment.now ? (
              <div className="focus-routine">
                <i style={{ background: moment.now.color }} />
                <div><strong>{moment.now.name}</strong><span>until {moment.now.until} · {minutesText(moment.now.left)} left</span></div>
              </div>
            ) : <p className="focus-muted">Nothing planned right now.</p>}
            {moment.now && (blockRhythm
              ? (!run && state.presetId !== blockRhythm && <button type="button" className="focus-routine-suggest" onClick={() => set({ presetId: blockRhythm })}>
                  Use {presetById(blockRhythm).name} for this block</button>)
              : <p className="focus-muted">A break block. The timer can wait.</p>)}
            {moment.next && <p className="focus-muted">Next: {moment.next.name} at {moment.next.at}</p>}
          </section>
        )}

        <section className="focus-block">
          <h2>Today’s calendar</h2>
          {agenda.length ? (
            <ol className="focus-agenda">
              {agenda.map(o => {
                const past = !o.event.allDay && (o.event.end ?? o.event.start ?? 0) < nowMin;
                const current = !o.event.allDay && (o.event.start ?? 0) <= nowMin && !past;
                return <li key={o.key} data-past={past || o.done || undefined} data-now={current || undefined}>
                  <time>{o.event.allDay ? "All day" : formatRange(o.event, hour24)}</time><span>{o.event.title}</span>
                </li>;
              })}
            </ol>
          ) : <p className="focus-muted">Nothing on the calendar today.</p>}
        </section>
      </aside>

      <section ref={stageRef} className="focus-stage" data-page={page}>
        <div className="focus-pages" data-held={pull?.held || undefined} onPointerDown={grab}
          style={{ transform: `translateX(calc(${-page * 50}% + ${pull?.dx ?? 0}px))` }}>
          <div className="focus-page" inert={page !== 0} aria-hidden={page !== 0}>
            <button type="button" className="focus-phase" title="Choose a rhythm" aria-expanded={sheet === "rhythm"} onClick={() => setSheet(sheet === "rhythm" ? null : "rhythm")}>{label}</button>
            <TimerFace face={state.face} ms={left} progress={progress} length={phase.minutes} />
            {run ? (
              <p className="focus-intention">{phase.kind === "focus" ? (run.intention || "Focusing") : breakIdea}</p>
            ) : (
              <input className="focus-intention-input" value={intention} onChange={e => setIntention(e.target.value)} placeholder="What will you focus on?"
                aria-label="What will you focus on?" onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); start(); } }} />
            )}
            <div className="focus-controls">
              <button type="button" className="focus-ctrl" aria-label="Reset" title="Reset (R)" onClick={reset} disabled={!run}><RotateCcw size={18} /></button>
              <button type="button" className="focus-play" aria-label={running ? "Pause" : "Start"} title="Start or pause (Space)" onClick={toggle}>
                {running ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" />}
              </button>
              {run && isOpen(run) ? (
                <button type="button" className="focus-ctrl is-wide" onClick={skip}>Take a break</button>
              ) : (
                <button type="button" className="focus-ctrl" aria-label="Skip to next" title="Skip (S)" onClick={skip} disabled={!run}><SkipForward size={18} /></button>
              )}
              {run && phase.minutes > 0 && <button type="button" className="focus-ctrl is-wide" onClick={() => set({ run: addMinutes(run, 5) })} title="Add 5 minutes (+)">+5 min</button>}
            </div>
            <ol className="focus-plan" aria-label="Plan">
              {(run?.phases ?? plan).map((p, i) => (
                <li key={i} data-kind={p.kind} data-state={!run ? "todo" : i < run.index ? "done" : i === run.index ? "now" : "todo"}
                  style={{ flexGrow: Math.max(1, p.minutes || 25) }} title={`${phaseName(p)}${p.minutes ? ` · ${p.minutes} min` : ""}`} />
              ))}
            </ol>
          </div>
          <div className="focus-page" inert={page !== 1} aria-hidden={page !== 1}>
            <TodoList todos={state.todos} onChange={todos => set({ todos })} />
          </div>
        </div>
        <nav className="focus-dots" aria-label="Pages">
          <button type="button" aria-current={page === 0 || undefined} onClick={() => setPage(0)}>Timer</button>
          <button type="button" aria-current={page === 1 || undefined} onClick={() => setPage(1)}>
            To do{state.todos.some(t => !t.done) && <i>{state.todos.filter(t => !t.done).length}</i>}
          </button>
        </nav>
      </section>

      <aside className="focus-side focus-right" aria-label="Notes">
        <PinnedNotes pinned={state.pinned} onChange={pinned => set({ pinned })} />
      </aside>

      <Stickies stickies={stickies} update={updateStickies} area={roomRef} />

      {eyeNudge && <div className="focus-nudge" role="status">Rest your eyes: look at something far away for 20 seconds.</div>}

      {sheet === "rhythm" && <RhythmSheet state={state} set={set} running={!!run} onClose={() => setSheet(null)} onPick={() => set({ run: null })} />}
      {sheet === "settings" && <SettingsSheet state={state} set={set} onClose={() => setSheet(null)} />}
    </main>
  );
}

// ---------- Rhythms ----------

function RhythmSheet({ state, set, running, onClose, onPick }: {
  state: FocusState; set: (p: Partial<FocusState>) => void; running: boolean; onClose: () => void; onPick: () => void;
}) {
  const choose = (presetId: string) => { if (running) onPick(); set({ presetId }); onClose(); };
  const c = state.custom;
  return (
    <div className="focus-sheet-scrim" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="focus-sheet" role="dialog" aria-label="Choose a rhythm">
        <header><h2>Choose a rhythm</h2><button type="button" className="focus-icon" aria-label="Close" onClick={onClose}><X size={16} /></button></header>
        {running && <p className="focus-muted">Choosing a rhythm ends the current session.</p>}
        <div className="focus-rhythms">
          {PRESETS.map((p: Preset) => (
            <button key={p.id} type="button" className="focus-rhythm" aria-pressed={state.presetId === p.id} onClick={() => choose(p.id)}>
              <strong>{p.name}</strong><span className="focus-rhythm-line">{p.rhythm}</span><span className="focus-rhythm-why">{p.why}</span>
            </button>
          ))}
          <div className="focus-rhythm is-custom" aria-pressed={state.presetId === "custom"}>
            <strong>Your own</strong>
            <span className="focus-rhythm-line">Any length, from a few minutes to many hours.</span>
            <div className="focus-custom">
              <label>Focus<input type="number" min={1} max={600} value={c.focus} onChange={e => set({ custom: { ...c, focus: Math.max(1, Math.min(600, +e.target.value || 1)) } })} />min</label>
              <label>Break<input type="number" min={0} max={120} value={c.rest} onChange={e => set({ custom: { ...c, rest: Math.max(0, Math.min(120, +e.target.value || 0)) } })} />min</label>
              <label>Rounds<input type="number" min={1} max={12} value={c.rounds} onChange={e => set({ custom: { ...c, rounds: Math.max(1, Math.min(12, +e.target.value || 1)) } })} /></label>
            </div>
            <div className="focus-quick">
              {[15, 30, 45, 60, 120, 180, 300].map(m => (
                <button key={m} type="button" onClick={() => set({ custom: { ...c, focus: m, rounds: 1 } })}>{m < 60 ? `${m}m` : `${m / 60}h`}</button>
              ))}
            </div>
            <button type="button" className="focus-use" onClick={() => choose("custom")}>Use this</button>
          </div>
        </div>
      </div>
    </div>
  );
}

function SettingsSheet({ state, set, onClose }: { state: FocusState; set: (p: Partial<FocusState>) => void; onClose: () => void }) {
  return (
    <div className="focus-sheet-scrim" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="focus-sheet is-small" role="dialog" aria-label="Focus settings">
        <header><h2>Settings</h2><button type="button" className="focus-icon" aria-label="Close" onClick={onClose}><X size={16} /></button></header>
        <div className="focus-setting"><span>Timer style</span>
          <div className="focus-steps">
            {FACES.map(f => <button key={f.id} type="button" aria-pressed={state.face === f.id} onClick={() => set({ face: f.id })}>{f.name}</button>)}
          </div>
        </div>
        <div className="focus-setting"><span>Colour</span>
          <div className="focus-accents">{ACCENTS.map(a => <button key={a} type="button" data-accent={a} aria-label={a} aria-checked={state.accent === a} role="radio" onClick={() => set({ accent: a })} />)}</div>
        </div>
        <div className="focus-setting"><span>Daily focus goal</span>
          <div className="focus-steps">
            {[120, 180, 240, 300].map(m => <button key={m} type="button" aria-pressed={state.goalMinutes === m} onClick={() => set({ goalMinutes: m })}>{m / 60}h</button>)}
          </div>
        </div>
        <label className="focus-setting"><span>Eye rest reminder every 20 minutes</span>
          <input type="checkbox" className="focus-switch" checked={state.eyeBreaks} onChange={e => set({ eyeBreaks: e.target.checked })} /></label>
        <label className="focus-setting"><span>{state.sound ? <Volume2 size={14} /> : <VolumeX size={14} />} Chime between phases</span>
          <input type="checkbox" className="focus-switch" checked={state.sound} onChange={e => set({ sound: e.target.checked })} /></label>
        <p className="focus-muted">Shortcuts: Space start or pause · S skip · R reset · + add 5 minutes · D today and notes · N sticky note · F full screen</p>
      </div>
    </div>
  );
}

// ---------- Pinned notes ----------

function PinnedNotes({ pinned, onChange }: { pinned: string[]; onChange: (ids: string[]) => void }) {
  const [notes, setNotes] = useState<NoteSummary[] | null>(null);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [open, setOpen] = useState<{ id: string; title: string; text: string } | null>(null);
  useEffect(() => { void listAllNotes().then(setNotes).catch(() => setNotes([])); }, []);
  const byId = useMemo(() => new Map((notes ?? []).map(n => [n.id, n])), [notes]);
  const q = query.trim().toLocaleLowerCase();
  const matches = q ? (notes ?? []).filter(n => !pinned.includes(n.id) && (n.title.toLocaleLowerCase().includes(q) || n.excerpt.toLocaleLowerCase().includes(q))).slice(0, 6) : [];

  async function read(id: string) {
    try { const n = await getNote(id); setOpen({ id, title: n.title || "Untitled", text: n.content_text }); } catch { /* note gone */ }
  }

  return (
    <section className="focus-block focus-pins">
      <header className="focus-block-head">
        <h2>Pinned</h2>
        <button type="button" className="focus-icon is-small" aria-label="Pin a note" onClick={() => setSearching(v => !v)}><Plus size={15} /></button>
      </header>
      {searching && (
        <div className="focus-search">
          <Search size={14} aria-hidden="true" />
          <input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a note to pin" aria-label="Find a note to pin"
            onKeyDown={e => { if (e.key === "Escape") { setSearching(false); setQuery(""); } }} />
          {matches.length > 0 && (
            <ul>{matches.map(n => (
              <li key={n.id}><button type="button" onClick={() => { onChange([...pinned, n.id]); setQuery(""); setSearching(false); }}>
                <strong>{n.title || "Untitled"}</strong><span>{n.space_name} · {n.folder_name}</span>
              </button></li>
            ))}</ul>
          )}
        </div>
      )}
      {pinned.length === 0 && !searching && <p className="focus-muted">Pin notes you want in view while you work: a checklist, an outline, a quote.</p>}
      <ul className="focus-pin-list">
        {pinned.map(id => {
          const n = byId.get(id);
          if (!n) return null;
          return (
            <li key={id}>
              <button type="button" className="focus-pin" onClick={() => void read(id)}>
                <strong><Pin size={12} aria-hidden="true" />{n.title || "Untitled"}</strong>
                {n.excerpt && <span>{n.excerpt}</span>}
              </button>
              <button type="button" className="focus-icon is-small focus-unpin" aria-label={`Unpin ${n.title}`} onClick={() => onChange(pinned.filter(x => x !== id))}><PinOff size={13} /></button>
            </li>
          );
        })}
      </ul>
      {open && (
        <div className="focus-sheet-scrim" onPointerDown={e => { if (e.target === e.currentTarget) setOpen(null); }}
          onKeyDown={e => { if (e.key === "Escape") setOpen(null); }}>
          <article className="focus-reader" role="dialog" aria-label={open.title} tabIndex={-1} ref={el => el?.focus()}>
            <header><h2>{open.title}</h2><button type="button" className="focus-icon" aria-label="Close" onClick={() => setOpen(null)}><X size={16} /></button></header>
            <div className="focus-reader-body">{open.text || "This note is empty."}</div>
          </article>
        </div>
      )}
    </section>
  );
}
