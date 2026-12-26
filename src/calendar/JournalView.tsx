import { usePaneKeys } from "../windows/paneScope";
// The Calendar's Journal: a small month on the left, one plain page of writing per day on the right.
// Pages are kept by date in their own table, never in Spaces, folders or note search.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { getDailyEntry, listJournal } from "../lib/api";
import { useDocumentSaveShortcut } from "../components/useDocumentSaveShortcut";
import { useWindowCloseSave } from "../lib/windowCloseSave";
import type { JournalDay } from "../types";
import { MONTHS, addDays, addMonths, fromKey, monthGrid } from "./calendarModel";
import { dayLabel, placeholderFor, wordCount } from "./journalModel";
import { draftOf, hasUnsaved, saveAllJournal, saveDay, setDraft, type JournalPage } from "./journalStore";

const SAVE_DELAY = 600;
const RECENT = 6;
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const pressable = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("button, a, [role=button]");
const short = (day: string) => fromKey(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

/** loading: opening the day · failed: the day could not be opened · error: a page could not be saved. */
type Status = "loading" | "failed" | "saved" | "waiting" | "saving" | "error";

export function JournalView({ today, weekStart }: { today: string; weekStart: 0 | 1 }) {
  const ownsKeys = usePaneKeys();
  const [day, setDay] = useState(today);
  const [month, setMonth] = useState(today);
  const [page, setPage] = useState<JournalPage | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [attempt, setAttempt] = useState(0);
  const [marks, setMarks] = useState<Set<string>>(new Set());
  const [recent, setRecent] = useState<JournalDay[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const area = useRef<HTMLTextAreaElement>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  // ---------- The month on the left ----------
  const m = fromKey(month);
  const grid = useMemo(() => {
    const all = monthGrid(m.getFullYear(), m.getMonth(), weekStart);
    // Five rows when the sixth is all next month.
    return all.slice(35).every(k => fromKey(k).getMonth() !== m.getMonth()) ? all.slice(0, 35) : all;
  }, [month, weekStart]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useRef<[string, string]>([grid[0], grid[grid.length - 1]]);
  shown.current = [grid[0], grid[grid.length - 1]];

  // ---------- Which days have writing ----------
  const asked = useRef(0);
  const refreshLists = useCallback(async () => {
    const ask = ++asked.current;
    const [from, to] = shown.current;
    try {
      const [inView, latest] = await Promise.all([listJournal(from, to, 60), listJournal("0001-01-01", "9999-12-31", RECENT)]);
      // A slower, older answer must not replace a newer one.
      if (!alive.current || ask !== asked.current) return;
      setMarks(new Set(inView.map(d => d.date)));
      setRecent(latest);
    } catch { /* the page still works without the marks */ }
  }, []);
  useEffect(() => { void refreshLists(); }, [grid, refreshLists]);

  // ---------- Saving ----------
  /** Writes every waiting page, from any day. */
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!hasUnsaved()) return true;
    if (alive.current) setStatus(s => s === "failed" || s === "loading" ? s : "saving");
    const ok = await saveAllJournal();
    if (!alive.current) return ok;
    setStatus(s => s === "failed" || s === "loading" ? s : ok ? "saved" : "error");
    if (ok) void refreshLists();
    return ok;
  }, [refreshLists]);
  useDocumentSaveShortcut(() => void flush(), page !== null);
  useWindowCloseSave(() => saveAllJournal());
  // Leaving the Journal writes whatever is still waiting.
  useEffect(() => () => { window.clearTimeout(timer.current); void saveAllJournal(); }, []);

  // ---------- Opening a day ----------
  useEffect(() => {
    let current = true;
    setPage(null);
    setStatus("loading");
    const waiting = draftOf(day);
    if (waiting) {
      // A page left unsaved earlier: show it as typed and try writing it again.
      setPage(waiting);
      setStatus("saving");
      saveDay(day).then(() => { if (current) setStatus(s => s === "saving" ? "saved" : s); })
        .catch(() => { if (current) setStatus("error"); });
      return () => { current = false; };
    }
    getDailyEntry(day).then(entry => {
      if (!current) return;
      setPage({ body: entry.body, goals_json: entry.goals_json, plan_json: entry.plan_json });
      setStatus("saved");
    // Never show a blank page for a day that could not be read: typing on it would replace the real one.
    }).catch(() => { if (current) setStatus("failed"); });
    return () => { current = false; };
  }, [day, attempt]);

  // Today's empty page is ready to type in straight away.
  const ready = page !== null;
  useEffect(() => { if (ready && day === today && !page?.body) area.current?.focus({ preventScroll: true }); }, [ready, day]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = useCallback((next: string) => {
    if (next === day) return;
    window.clearTimeout(timer.current);
    // The page being left is written now; a failure keeps it waiting, and the footer offers to retry.
    void saveDay(day).then(() => { if (alive.current) void refreshLists(); }).catch(() => { if (alive.current) setStatus("error"); });
    setDay(next);
    if (next.slice(0, 7) !== month.slice(0, 7)) setMonth(next);
  }, [day, month, refreshLists]);

  function write(body: string) {
    if (!page) return;
    const next = { ...page, body };
    setPage(next);
    setDraft(day, next);
    setStatus("waiting");
    // The mark follows the writing at once, before the save lands.
    setMarks(cur => {
      const has = cur.has(day), want = !!body.trim();
      if (has === want) return cur;
      const s = new Set(cur); if (want) s.add(day); else s.delete(day); return s;
    });
    window.clearTimeout(timer.current);
    const saving = day;
    timer.current = window.setTimeout(() => {
      if (alive.current) setStatus("saving");
      saveDay(saving)
        .then(() => { if (alive.current) { setStatus(s => s === "saving" ? "saved" : s); void refreshLists(); } })
        .catch(() => { if (alive.current) setStatus("error"); });
    }, SAVE_DELAY);
  }

  // ---------- Keys ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!ownsKeys(e)) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || document.querySelector("dialog[open], .cal-settings")) return;
      if (typing(e.target)) {
        if (e.key === "Escape" && e.target === area.current) { e.preventDefault(); area.current?.blur(); }
        return;
      }
      const k = e.key.toLowerCase();
      const run = k === "arrowleft" ? () => open(addDays(day, -1)) : k === "arrowright" ? () => open(addDays(day, 1))
        : k === "t" ? () => open(today)
        // Enter on a button presses the button; anywhere else it starts writing.
        : k === "enter" && !pressable(e.target) ? () => area.current?.focus() : null;
      if (run) { e.preventDefault(); e.stopPropagation(); run(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [day, today, open]);

  // ---------- Drawing ----------
  const letters = useMemo(() => grid.slice(0, 7).map(k => fromKey(k).toLocaleDateString(undefined, { weekday: "narrow" })), [grid]);
  const d = fromKey(day);
  const label = dayLabel(day, today);
  const words = page ? wordCount(page.body) : 0;
  const statusText = status === "error" ? "Not saved" : status === "saved" ? "Saved"
    : status === "waiting" || status === "saving" ? "Saving…" : status === "failed" ? "This day could not be opened" : "";

  return (
    <div className="journal">
      <aside className="journal-side" aria-label="Pick a day">
        <div className="journal-month-head">
          <h2>{MONTHS[m.getMonth()]} <span>{m.getFullYear()}</span></h2>
          {month.slice(0, 7) !== today.slice(0, 7) && <button type="button" className="cal-today-btn" onClick={() => setMonth(today)}>This month</button>}
          <button type="button" className="cal-icon" aria-label="Previous month" onClick={() => setMonth(x => addMonths(x, -1))}><ChevronLeft size={16} /></button>
          <button type="button" className="cal-icon" aria-label="Next month" onClick={() => setMonth(x => addMonths(x, 1))}><ChevronRight size={16} /></button>
        </div>
        <div className="journal-grid" aria-label={`${MONTHS[m.getMonth()]} ${m.getFullYear()}`}>
          {letters.map((l, i) => <span key={`h${i}`} className="journal-wd" aria-hidden="true">{l}</span>)}
          {grid.map(k => {
            const date = fromKey(k);
            const written = marks.has(k);
            return (
              <button key={k} type="button" className="journal-day" data-out={date.getMonth() !== m.getMonth() || undefined}
                aria-current={k === day ? "date" : undefined} data-today={k === today || undefined} data-written={written || undefined}
                aria-label={`${date.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}${k === today ? ", today" : ""}${written ? ", written" : ""}`}
                title={k === today ? "Today" : undefined}
                onClick={() => open(k)}>
                {date.getDate()}
              </button>
            );
          })}
        </div>

        <section className="journal-recent" aria-label="Recent pages">
          <h3>Recent</h3>
          {recent.length === 0 ? <p className="journal-none">Nothing written yet.</p> : (
            <ul>
              {recent.map(r => (
                <li key={r.date}>
                  <button type="button" aria-current={r.date === day ? "true" : undefined} onClick={() => open(r.date)}>
                    <span className="journal-recent-date">{dayLabel(r.date, today) ?? short(r.date)}</span>
                    <span className="journal-recent-text">{r.preview}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>

      <article className="journal-page" aria-label={`Journal for ${d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}`}>
        <header className="journal-page-head">
          <div className="journal-when">
            <h1>{d.toLocaleDateString(undefined, { weekday: "long" })}</h1>
            <p>
              {d.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}
              {label && <span className="journal-rel" data-today={day === today || undefined}>{label}</span>}
            </p>
          </div>
          <div className="journal-step">
            <button type="button" className="cal-icon" aria-label="Previous day" title="Previous day (←)" onClick={() => open(addDays(day, -1))}><ChevronLeft size={17} /></button>
            {day !== today && <button type="button" className="cal-today-btn" title="Today (T)" onClick={() => open(today)}>Today</button>}
            <button type="button" className="cal-icon" aria-label="Next day" title="Next day (→)" onClick={() => open(addDays(day, 1))}><ChevronRight size={17} /></button>
          </div>
        </header>
        <textarea ref={area} className="journal-text" value={page?.body ?? ""} disabled={!page} spellCheck
          placeholder={page ? placeholderFor(day, today) : ""} aria-label="Journal page"
          onChange={e => write(e.target.value)} />
        <footer className="journal-foot" aria-live="polite">
          <span>{page ? (words === 1 ? "1 word" : `${words} words`) : ""}</span>
          {statusText && <span data-status={status}>
            {statusText}
            {status === "error" && <button type="button" onClick={() => void flush()}>Retry</button>}
            {status === "failed" && <button type="button" onClick={() => setAttempt(a => a + 1)}>Try again</button>}
          </span>}
        </footer>
      </article>
    </div>
  );
}
