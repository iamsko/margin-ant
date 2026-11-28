import { confirmRemoval } from "./HoldDelete";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Check, CheckCheck, ChevronDown, Plus, Save, X } from "lucide-react";
import { getDailyEntry, saveDailyEntry } from "../lib/api";
import { parsePlan, type PlanBlock } from "../lib/dayPlan";
import { parseDateKey, todayKey } from "../lib/dailyDate";
import { computeReadingStats } from "../lib/markdown";
import type { DailyEntry, DailyGoal } from "../types";
import { DayPlanner } from "./DayPlanner";
import { HabitBlocks } from "./HabitBlocks";
import { useDocumentSaveShortcut } from "./useDocumentSaveShortcut";
import { useWindowCloseSave } from "../lib/windowCloseSave";

const STARTERS = ["What mattered most today?", "One win to remember", "Clearing my head"];
type Fields = Pick<DailyEntry, "body" | "goals_json" | "plan_json">;

// Keep newer edits and recoverable drafts across rapid date changes or navigation.
const unsaved = new Map<string, Fields>();
const saves = new Map<string, Promise<void>>();
function persist(date: string): Promise<void> {
  const running = saves.get(date);
  if (running) return running;
  if (!unsaved.has(date)) return Promise.resolve();
  const save = async () => {
    let draft: Fields | undefined;
    while ((draft = unsaved.get(date))) {
      await saveDailyEntry(date, draft.body, draft.goals_json, draft.plan_json);
      if (unsaved.get(date) === draft) unsaved.delete(date);
    }
  };
  const result = save().finally(() => { saves.delete(date); });
  saves.set(date, result);
  return result;
}

function readGoals(json: string): DailyGoal[] {
  try {
    const data: unknown = JSON.parse(json);
    return Array.isArray(data) ? data.filter(g => g && typeof g.text === "string").map(g => ({
      id: typeof g.id === "string" ? g.id : crypto.randomUUID(),
      text: g.text, done: Boolean(g.done),
    })) : [];
  } catch { return []; }
}

export interface DailyDocumentHandle { flush: () => Promise<boolean> }
interface Props { date: string; showPlan: boolean; onChanged: () => void }

export const DailyDocument = forwardRef<DailyDocumentHandle, Props>(function DailyDocument({ date, showPlan, onChanged }, ref) {
  const [entry, setEntry] = useState<Fields | null>(null);
  const [failedLoad, setFailedLoad] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [status, setStatus] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [newGoal, setNewGoal] = useState("");
  const [showPrompts, setShowPrompts] = useState(false);
  const [showRoutine, setShowRoutine] = useState(true);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const mounted = useRef(false);
  const onChangeRef = useRef(onChanged);
  onChangeRef.current = onChanged;

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!unsaved.has(date) && !saves.has(date)) return true;
    if (mounted.current) setStatus("saving");
    try {
      await persist(date);
      if (mounted.current) setStatus("saved");
      onChangeRef.current();
      return true;
    } catch {
      if (mounted.current) setStatus("error");
      return false;
    }
  }, [date]);
  useImperativeHandle(ref, () => ({ flush }), [flush]);
  useDocumentSaveShortcut(flush, Boolean(entry));
  useWindowCloseSave(flush);

  useEffect(() => {
    let cancelled = false;
    mounted.current = true;
    setFailedLoad(false);
    (async () => {
      const draft = unsaved.get(date);
      if (draft) {
        setEntry(draft);
        setStatus("saving");
        void flush();
        return;
      }
      try {
        await saves.get(date);
        const row = await getDailyEntry(date);
        if (!cancelled) setEntry(row);
      } catch {
        if (!cancelled) setFailedLoad(true);
      }
    })();
    const onHide = () => { void flush(); };
    window.addEventListener("pagehide", onHide);
    return () => {
      cancelled = true;
      mounted.current = false;
      window.removeEventListener("pagehide", onHide);
      void flush();
    };
  }, [date, flush, loadAttempt]);

  const edit = (changed: Partial<Fields>) => {
    if (!entry) return;
    const next = { ...entry, ...changed };
    unsaved.set(date, next);
    setEntry(next);
    setStatus("dirty");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void flush(); }, 450);
  };

  const body = entry?.body ?? "";
  useEffect(() => {
    const el = textArea.current;
    if (!el || showPlan) return;
    const resize = () => {
      el.style.height = "auto";
      el.style.height = `${Math.max(el.scrollHeight, 300)}px`;
    };
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [body, showPlan, showRoutine, entry === null]);

  if (!entry) {
    return <div className="journal-loading" role="status">
      {failedLoad ? <>Couldn’t open this entry. <button type="button" onClick={() => setLoadAttempt(a => a + 1)}>Try again</button></> : "Opening entry…"}
    </div>;
  }

  const goals = readGoals(entry.goals_json);
  const setGoals = (next: DailyGoal[]) => edit({ goals_json: JSON.stringify(next) });
  const changePlan = (blocks: PlanBlock[]) => edit({ plan_json: JSON.stringify(blocks) });
  const addGoal = () => {
    if (!newGoal.trim()) return;
    setGoals([...goals, { id: crypto.randomUUID(), text: newGoal.trim(), done: false }]);
    setNewGoal("");
  };
  const stats = computeReadingStats(body);
  const saveStatus = <span className="journal-save">
    <button className="journal-save-action" type="button" onClick={() => { void flush(); }}
      data-testid="daily-save" aria-label={status === "error" ? "Retry saving entry" : "Save entry"}
      aria-keyshortcuts="Control+S Meta+S" title="Save entry (Ctrl+S / ⌘S)">
      {status === "saved" ? <CheckCheck size={14} aria-hidden="true" /> : <Save size={14} aria-hidden="true" />}
      <span role="status" data-testid="daily-save-status">{status === "error" ? "Save failed · Retry"
        : status === "saving" ? "Saving…" : status === "dirty" ? "Save now" : "Saved"}</span>
    </button>
  </span>;

  if (showPlan) {
    return <div className="journal-dated" data-testid="daily-plan-panel">
      <div className="journal-section-head"><h1>Day plan</h1>{saveStatus}</div>
      <p className="journal-section-sub">{parseDateKey(date).toLocaleDateString(undefined, {dateStyle: "full"})} · One-time blocks and goals</p>
      <div className="journal-dated-layout">
        <DayPlanner blocks={parsePlan(entry.plan_json)} onChange={changePlan} isToday={date === todayKey()} />
        <section className="journal-goals">
          <h2>Goals</h2>
          {goals.length > 0 && <ul>{goals.map((goal) => <li key={goal.id}>
            <button type="button" role="checkbox" className="daily-check" aria-checked={goal.done} aria-label={`Complete ${goal.text}`}
              onClick={() => setGoals(goals.map(g => g.id === goal.id ? {...g, done: !g.done} : g))}>{goal.done && <Check size={13} />}</button>
            <input aria-label="Goal" className={goal.done ? "checked-goal" : ""} value={goal.text} onChange={e => setGoals(goals.map(g => g.id === goal.id ? {...g, text: e.target.value} : g))} />
            <button type="button" aria-label={`Remove ${goal.text}`} onClick={async()=>{if(await confirmRemoval("Delete goal?"))setGoals(goals.filter(g=>g.id!==goal.id));}}><X size={14} /></button>
          </li>)}</ul>}
          <form className="journal-goal-add" onSubmit={e => {e.preventDefault(); addGoal();}}>
            <input aria-label="New goal" placeholder="Add a goal…" value={newGoal} onChange={e => setNewGoal(e.target.value)} data-testid="daily-add-goal" />
            <button type="submit" disabled={!newGoal.trim()} aria-label="Add goal"><Plus size={16} /></button>
          </form>
        </section>
      </div>
    </div>;
  }

  const applyStarter = (prompt: string) => {
    edit({body: prompt + "\n\n"});
    setShowPrompts(false);
    requestAnimationFrame(() => {
      textArea.current?.focus();
      textArea.current?.setSelectionRange(prompt.length + 2, prompt.length + 2);
    });
  };
  return <div className={`journal-workspace${showRoutine ? "" : " is-focused"}`} data-testid="daily-write-panel">
    <article className="journal-entry">
      <header className="journal-heading">
        <div className="journal-heading-top">
          <div className="journal-context">{parseDateKey(date).toLocaleDateString(undefined, {weekday: "long", year: "numeric"})}</div>
          <button type="button" className="journal-subtle-btn" aria-expanded={showRoutine} onClick={() => setShowRoutine(!showRoutine)}>
            {showRoutine ? "Hide routine" : "Show routine"}
          </button>
        </div>
        <h1>{parseDateKey(date).toLocaleDateString(undefined, {month: "long", day: "numeric"})}</h1>
        <div className="journal-meta">
          <span>{stats.words} {stats.words === 1 ? "word" : "words"}</span>
          {stats.words > 0 && <span>{stats.readingMinutes} min read</span>}
          {saveStatus}
        </div>
      </header>
      <textarea ref={textArea} className="journal-body" aria-label="Daily writing" placeholder="What’s on your mind?" value={body}
        onChange={e => edit({body: e.target.value})} data-testid="daily-body" spellCheck />
      {!body.trim() && <div className="journal-prompts">
        <button className="journal-subtle-btn" type="button" aria-expanded={showPrompts} onClick={() => setShowPrompts(!showPrompts)}>Writing prompts <ChevronDown size={14} /></button>
        {showPrompts && <div className="journal-prompt-list">{STARTERS.map(prompt => <button key={prompt} type="button" onClick={() => applyStarter(prompt)}>{prompt}</button>)}</div>}
      </div>}
    </article>
    {showRoutine && <aside className="journal-routine" aria-label="Daily routine"><HabitBlocks date={date} compact onChanged={onChanged} /></aside>}
  </div>;
});
