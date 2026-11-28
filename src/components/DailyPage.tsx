import { useRef, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarClock, CalendarDays, LayoutGrid, PenLine } from "lucide-react";
import { parseDateKey } from "../lib/dailyDate";
import { DayCalendar } from "./DayCalendar";
import { DailyDocument, type DailyDocumentHandle } from "./DailyDocument";
import { HabitBlocks } from "./HabitBlocks";
import "../styles/daily-studio.css";

export type DailyTab = "overview" | "write" | "plan";

interface Props {
  date: string;
  tab: DailyTab;
  onSelectDate: (date: string) => void;
  onSelectTab: (tab: DailyTab) => void;
  onBack: () => void;
  onChanged: () => void;
  refreshKey: number;
}

export function DailyPage({ date, tab, onSelectDate, onSelectTab, onBack, onChanged, refreshKey }: Props) {
  const documentRef = useRef<DailyDocumentHandle>(null);
  const activeTab = useRef<HTMLButtonElement>(null);
  const [expandedRoutine, setExpandedRoutine] = useState(false);
  const studioScroll = useRef<HTMLDivElement>(null);
  const dateDetails = parseDateKey(date).toLocaleDateString(undefined, { dateStyle: "full" });
  const navigate = async (action: () => void) => {
    if (documentRef.current && !await documentRef.current.flush()) return;
    action();
  };
  const changeTab = (next: DailyTab, focusTab = false) => {
    if (next === tab) return;
    void navigate(() => {
      onSelectTab(next);
      if (focusTab) requestAnimationFrame(() => activeTab.current?.focus());
    });
  };

  return (
    <main className="daily-studio" aria-label="Daily" data-testid="daily-page" onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      if ((event.target as HTMLElement).closest("input, select, [role='combobox']")) return;
      event.preventDefault();
      if (tab === "overview" && expandedRoutine) setExpandedRoutine(false);
      else if (tab === "overview") void navigate(onBack);
      else changeTab("overview", true);
    }}>
      <header className="studio-bar">
        <button type="button" className="studio-back" onClick={() => { void navigate(onBack); }} data-testid="daily-back">
          <ArrowLeft size={15} /><span>Notes</span>
        </button>
        <nav className="studio-nav" aria-label="Daily views">
          <div className="studio-tabs" role="tablist" aria-label="Daily workspace" onKeyDown={e => {
            if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
              e.preventDefault();
              const next = e.key === "Home" ? "overview" : e.key === "End" ? "write" : tab === "overview" ? "write" : "overview";
              changeTab(next, true);
            }
          }}>
            {(["overview", "write"] as const).map(id => {
              const Icon = id === "overview" ? LayoutGrid : PenLine;
              return <button key={id} id={`daily-tab-${id}`} type="button" role="tab" aria-controls="daily-content"
                ref={tab === id ? activeTab : undefined} tabIndex={tab === id || (tab === "plan" && id === "overview") ? 0 : -1} aria-selected={tab === id}
                className={tab === id ? "is-active" : ""} onClick={() => changeTab(id)} data-testid={`daily-tab-${id}`}>
                <Icon size={15} /> {id === "overview" ? "Overview" : "Writing"}
              </button>;
            })}
          </div>
        </nav>
        <div className="studio-tools">
          {tab !== "overview" && <label className="studio-date-input" title="Choose date">
            <CalendarDays size={14} />
            <input type="date" aria-label="Choose entry date" value={date} min="0001-01-01" max="9999-12-31" onChange={e => {
              const next = e.target.value;
              if (next && e.target.validity.valid && next !== date) void navigate(() => onSelectDate(next));
            }} />
          </label>}
          <button type="button" className={`studio-day-plan${tab === "plan" ? " is-active" : ""}`} aria-pressed={tab === "plan"}
            onClick={() => changeTab(tab === "plan" ? "overview" : "plan")} data-testid="daily-tab-plan">
            <CalendarClock size={15} /><span>Day plan</span>
          </button>
        </div>
      </header>
      <div className="studio-scroll scroller" ref={studioScroll} key={tab === "overview" ? "home" : "document"} id="daily-content"
        role={tab === "plan" ? "region" : "tabpanel"} aria-labelledby={tab === "plan" ? undefined : `daily-tab-${tab}`} aria-label={tab === "plan" ? "Day plan" : undefined}>
        {tab === "overview" ? <div className={"daily-home" + (expandedRoutine ? " is-routine-expanded" : "")}>
          <header className="daily-home-heading">
            <h1>Daily overview</h1><p>{dateDetails}</p>
          </header>
          <div className="daily-home-layout">
            <aside className="daily-home-calendar">
              <DayCalendar selectedDate={date} refreshKey={refreshKey} onSelectDate={onSelectDate} />
              <button type="button" className="studio-write-btn" onClick={() => changeTab("write")} data-testid="open-daily-writing">
                <PenLine size={15} /><span>Open daily writing</span><ArrowRight size={15} />
              </button>
            </aside>
            <section className="daily-home-routine" aria-label="Recurring daily routine">
              <HabitBlocks key={date} date={date} onChanged={onChanged} expanded={expandedRoutine}
                onToggleExpanded={() => {
                  setExpandedRoutine(current => !current);
                  studioScroll.current?.scrollTo({ top: 0 });
                }} />
            </section>
          </div>
        </div> : <DailyDocument key={date} ref={documentRef} date={date} showPlan={tab === "plan"} onChanged={onChanged} />}
      </div>
    </main>
  );
}
