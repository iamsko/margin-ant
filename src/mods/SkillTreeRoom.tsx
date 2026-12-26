import { usePaneKeys } from "../windows/paneScope";
// Skill Tree: name a skill, grow its tree however you like, and check off what you know.
import { useEffect, useRef, useState } from "react";
import { Sparkles, X } from "lucide-react";
import { AskPane } from "../sidekick/AskPane";
import type { AiBridge } from "../agent/AgentRoom";
import { addDays, fromKey, todayKey } from "../calendar/calendarModel";
import { TINTS, addOutline, branch, colorIndex, countFocus, emptySkill, hours, link, nextSteps, openSpot, practiced, readSkills, removeStep, setDone, tidy, type Skill, type Step } from "./skillsModel";
import { CORE, SkillCanvas, type CanvasHandle } from "./SkillCanvas";
import { makeId, useModDocument, useToday } from "./modStore";
import { ModShell, type RoomProps } from "./ModShell";
import "./skills.css";

/** Read once by the Focus room as its "What will you focus on?". */
export const FOCUS_INTENTION = "marginant.focus.intention";
const PICKED = "marginant.skills.picked";

function focusLog(): { day: string; minutes: number; intention: string; endedAt: number }[] {
  try { const log = JSON.parse(localStorage.getItem("marginant.focus.v1") ?? "{}").log; return Array.isArray(log) ? log : []; } catch { return []; }
}

export function SkillTreeRoom(props: RoomProps & { ai?: AiBridge }) {
  const ownsKeys = usePaneKeys();
  const { doc, update, remove, error, flush, toast, reload } = useModDocument("skills", readSkills);
  const [asking, setAsking] = useState(false);
  const today = useToday(todayKey);
  const [picked, setPickedState] = useState<string | null>(() => { try { return localStorage.getItem(PICKED); } catch { return null; } });
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const skills = doc?.skills ?? [];
  const skill = skills.find(s => s.id === picked) ?? skills[0];
  const setPicked = (id: string | null) => {
    setPickedState(id);
    try { if (id) localStorage.setItem(PICKED, id); else localStorage.removeItem(PICKED); } catch { /* not remembered */ }
  };

  // Focus sessions since last time, counted once the room opens.
  const ready = !!doc;
  useEffect(() => {
    if (!ready) return;
    const log = focusLog();
    update(d => {
      const next = d.skills.map(s => countFocus(s, log, makeId));
      return next.some((s, i) => s !== d.skills[i]) ? { ...d, skills: next } : d;
    });
  }, [ready, update]);

  async function practise(s: Skill, step?: string) {
    try { localStorage.setItem(FOCUS_INTENTION, step ? `${s.name}: ${step}` : s.name); } catch { /* it can be typed */ }
    if (await flush()) props.onNavigate("focus", 1);
  }
  const create = adding || !skill;
  const [renaming, setRenaming] = useState<string | null>(null);
  const rename = (id: string, to: string) => update(d => ({ ...d, skills: d.skills.map(s => s.id === id ? { ...s, name: to } : s) }));
  function drop(s: Skill) {
    const at = skills.findIndex(x => x.id === s.id), rest = skills.filter(x => x.id !== s.id);
    if (s.id === skill?.id) setPicked(rest[Math.min(at, rest.length - 1)]?.id ?? null);
    remove(`Deleted ${s.name || "Untitled"}`, d => ({ ...d, skills: d.skills.filter(x => x.id !== s.id) }),
      d => d.skills.some(x => x.id === s.id) ? d : { ...d, skills: [...d.skills.slice(0, at), s, ...d.skills.slice(at)] });
  }
  // Leaving the naming page without starting a skill.
  useEffect(() => {
    if (!adding || !skill) return;
    const key = (e: KeyboardEvent) => {
      if (!ownsKeys(e)) return; if (e.key === "Escape" && !document.querySelector('.room-options[data-open="true"]')) { e.preventDefault(); e.stopPropagation(); setAdding(false); } };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [adding, skill]);

  return (
    <ModShell {...props} room="skills" flush={flush} error={error} toast={toast} loading={!doc} bleed
      right={(skills.length > 0 || props.ai) && (
        <div className="skt-tabs" role="group" aria-label="Skills">
          {props.ai && <button type="button" className="skt-tab-new skt-ask" aria-pressed={asking} title="Ask the helper to build or grow a skill tree" onClick={() => setAsking(v => !v)}><Sparkles size={14} />Ask AI</button>}
          {skills.map(s => {
            const on = !create && s.id === skill?.id;
            return renaming === s.id ? (
              <input key={s.id} className="skt-tab-name" autoFocus defaultValue={s.name} aria-label="Rename skill" spellCheck={false} size={Math.max(6, s.name.length + 1)}
                onFocus={e => e.currentTarget.select()} onBlur={e => { const to = e.currentTarget.value.trim(); if (to && to !== s.name) rename(s.id, to); setRenaming(null); }}
                onKeyDown={e => { e.stopPropagation(); if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { e.currentTarget.value = s.name; e.currentTarget.blur(); } }} />
            ) : (
              <span key={s.id} className="skt-tab" data-on={on || undefined}>
                <button type="button" className="skt-tab-open" aria-pressed={on} title="Double-click to rename" onClick={() => { setPicked(s.id); setAdding(false); }} onDoubleClick={() => setRenaming(s.id)}>{s.name || "Untitled"}</button>
                <button type="button" className="skt-tab-x" aria-label={`Delete ${s.name || "Untitled"}`} title={`Delete ${s.name || "Untitled"}`} onClick={() => drop(s)}><X size={13} /></button>
              </span>
            );
          })}
          <button type="button" className="skt-tab-new" aria-pressed={create} onClick={() => { setName(""); setAdding(true); }}>New skill</button>
        </div>
      )}>
      {skill && <SkillGame skill={skill} asleep={create} today={today} canFocus={props.rooms.includes("focus")} onPractise={step => void practise(skill, step)}
        onChange={f => update(d => ({ ...d, skills: d.skills.map(s => s.id === skill.id ? f(s) : s) }))} onDelete={() => drop(skill)} />}
      {props.ai && asking && (
        <aside className="skt-ai" aria-label="Ask AI">
          <button type="button" className="skt-close" aria-label="Close" onClick={() => setAsking(false)}><svg width="14" height="14"><path d="M2 2L12 12M12 2L2 12" /></svg></button>
          <AskPane noteId="" noteTitle="" getMarkdown={() => null} setMarkdown={() => undefined}
            allNotes={props.ai.allNotes} folders={props.ai.folders} onOpenNote={props.ai.onOpenNote} onOpenBook={() => undefined}
            onCreateNote={props.ai.onCreateNote} onAction={props.ai.onAction as never}
            onRoom={() => { setAdding(false); void reload().then(() => { try { setPickedState(localStorage.getItem(PICKED)); } catch { /* keeps the current one */ } }); }} />
        </aside>
      )}
      {create && (
        <form className="skt-new" onSubmit={e => {
          e.preventDefault();
          if (!name.trim()) return;
          const s = emptySkill(makeId(), name.trim());
          update(d => ({ ...d, skills: [...d.skills, countFocus(s, focusLog(), makeId)] }));
          setName(""); setAdding(false); setPicked(s.id);
        }}>
          <label htmlFor="skt-new-name">What do you want to get good at?</label>
          <input id="skt-new-name" className="skt-new-input" autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="Guitar" aria-label="Skill name" autoComplete="off" spellCheck={false} />
          <button type="submit" className="skt-wide is-main" disabled={!name.trim()}>Begin</button>
        </form>
      )}
    </ModShell>
  );
}

function SkillGame({ skill, asleep, today, canFocus, onChange, onPractise, onDelete }: {
  skill: Skill; /** Behind the naming page: keys do nothing. */ asleep: boolean; today: string; canFocus: boolean;
  onChange: (f: (s: Skill) => Skill) => void; onPractise: (step?: string) => void; onDelete: () => void;
}) {
  const ownsKeys = usePaneKeys();
  const [selected, setSelected] = useState<string | null>(null);
  const canvas = useRef<CanvasHandle>(null);
  const title = useRef<HTMLInputElement>(null);
  const naming = useRef<string | null>(null);
  const live = useRef(skill); live.current = skill;
  // The panel waits a moment, so it never opens under the second press of a double-click.
  const [panel, setPanel] = useState<string | null>(null);
  useEffect(() => {
    if (!selected || naming.current === selected) { setPanel(selected); return; }
    // With a panel already open the next one takes its place at once.
    const t = window.setTimeout(() => { setPanel(selected); canvas.current?.show(selected); }, 260);
    return () => window.clearTimeout(t);
  }, [selected]);
  const step = skill.steps.find(s => s.id === selected);

  // A new step is named as soon as its panel is there.
  useEffect(() => {
    if (!selected || naming.current !== selected || !title.current) return;
    naming.current = null;
    title.current.focus();
    canvas.current?.show(selected);
  });

  // Undo, for this visit. Typing in the same field counts as one change.
  useEffect(() => {
    // Another skill: nothing chosen, and its own undo.
    setSelected(null); setPanel(null); naming.current = null;
    past.current = []; future.current = []; lastTag.current = "";
  }, [skill.id]);
  const past = useRef<Skill[]>([]), future = useRef<Skill[]>([]), lastTag = useRef("");
  function commit(f: (s: Skill) => Skill, tag = "") {
    const before = live.current, next = f(before);
    if (next === before) return;
    if (!tag || tag !== lastTag.current) { past.current.push(before); if (past.current.length > 100) past.current.shift(); }
    lastTag.current = tag; future.current = []; live.current = next;
    onChange(() => next);
  }
  function travel(from: Skill[], to: Skill[]) {
    const s = from.pop();
    if (!s) return;
    to.push(live.current); lastTag.current = "";
    // Practice is not rolled back with the tree.
    const next = { ...s, practice: live.current.practice, ignored: live.current.ignored };
    live.current = next; onChange(() => next);
  }

  function add(parent: string | null, at: { x: number; y: number } | null) {
    const id = makeId();
    commit(s => {
      const from = s.steps.find(x => x.id === parent) ?? null;
      const fresh: Step = { id, title: "", parent: from?.id ?? null, done: false, note: "", icon: "", color: null, ...(at ?? openSpot(s, from)) };
      return { ...s, steps: [...s.steps, fresh] };
    });
    naming.current = id;
    setSelected(id);
  }
  function toggle(id: string) {
    const was = live.current.steps.find(x => x.id === id)?.done;
    commit(s => setDone(s, id, !was));
  }
  function drop(id: string) {
    const up = live.current.steps.find(x => x.id === id)?.parent ?? null;
    commit(s => removeStep(s, id));
    setSelected(up);
  }
  const edit = (id: string, change: Partial<Step>, tag = "") => commit(s => ({ ...s, steps: s.steps.map(x => x.id === id ? { ...x, ...change } : x) }), tag);

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = e => {
    if (asleep || document.querySelector('.room-options[data-open="true"]')) return;
    const t = e.target as HTMLElement | null, typing = !!t?.closest?.("input, textarea, select");
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (e.key === "Escape") { if (typing || selected) { stop(); if (typing) t!.blur(); else setSelected(null); } return; }
    if (typing || t?.closest?.(".folio-dial") || e.altKey) return;
    if (mod && k === "z") { stop(); if (e.shiftKey) travel(future.current, past.current); else travel(past.current, future.current); return; }
    if (mod && k === "y") { stop(); travel(future.current, past.current); return; }
    if (mod) return;
    if (k === "0") { stop(); canvas.current?.fit(); return; }
    if (k === "+" || k === "=") { stop(); canvas.current?.zoom(1.25); return; }
    if (k === "-") { stop(); canvas.current?.zoom(.8); return; }
    // Buttons keep the keys that press them and move between them; the rest still drive the tree.
    if (t?.closest?.("button") && (k === " " || k === "enter" || k === "tab")) return;
    if (k === "tab" && selected) { stop(); add(step?.id ?? null, null); return; }
    const dirs: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
    if (dirs[k]) {
      stop();
      // To the nearest step that way.
      const [dx, dy] = dirs[k], from = step ?? { x: 0, y: 0 };
      const all = [...skill.steps.map(s => ({ id: s.id, x: s.x, y: s.y })), { id: CORE, x: 0, y: 0 }].filter(p => p.id !== (selected ?? CORE));
      const best = all.map(p => { const along = (p.x - from.x) * dx + (p.y - from.y) * dy, off = Math.abs((p.x - from.x) * dy) + Math.abs((p.y - from.y) * dx); return { p, along, cost: along + off * 2 }; })
        .filter(c => c.along > 8).sort((a, b) => a.cost - b.cost)[0];
      if (best) { setSelected(best.p.id); canvas.current?.show(best.p.id); }
      return;
    }
    if (!step) return;
    if (k === " ") { stop(); toggle(step.id); }
    else if (k === "enter") { stop(); setPanel(step.id); requestAnimationFrame(() => { title.current?.focus(); title.current?.select(); }); }
    else if (k === "delete" || k === "backspace") { stop(); drop(step.id); }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => ownsKeys(e) && keys.current(e);
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  return (
    <div className="skt" inert={asleep}>
      <SkillCanvas ref={canvas} skill={skill} selected={selected} onSelect={setSelected} onToggle={toggle} onGrow={add}
        onAddAt={at => add(null, at)} onLink={(a, b) => commit(s => link(s, a, b))}
        onMove={to => commit(s => ({ ...s, steps: s.steps.map(x => to.has(x.id) ? { ...x, ...to.get(x.id)! } : x) }))} />

      {!skill.steps.length && <p className="skt-hint">Pull out the tab beside the plate to add your first step.</p>}

      <div className="skt-tools" role="group" aria-label="View">
        <button type="button" aria-label="Zoom out" title="Zoom out (−)" onClick={() => canvas.current?.zoom(.8)}><svg width="16" height="16"><path d="M3 8H13" /></svg></button>
        <button type="button" aria-label="Zoom in" title="Zoom in (+)" onClick={() => canvas.current?.zoom(1.25)}><svg width="16" height="16"><path d="M3 8H13M8 3V13" /></svg></button>
        <button type="button" aria-label="See the whole tree" title="See the whole tree (0)" onClick={() => canvas.current?.fit()}><svg width="16" height="16"><path d="M2 6V2H6M10 2H14V6M14 10V14H10M6 14H2V10" /></svg></button>
        {skill.steps.length > 1 && <button type="button" aria-label="Tidy up" title="Set every step out evenly (Ctrl+Z puts it back)" onClick={() => { commit(tidy); requestAnimationFrame(() => canvas.current?.fit()); }}><svg width="16" height="16"><path d="M2 3H7M2 8H7M2 13H7M10 5.5H14M10 10.5H14" /></svg></button>}
      </div>
      {step && panel === step.id && (
        <aside className="skt-panel" key={step.id} aria-label={step.title || "New step"} style={{ ["--k" as string]: TINTS[colorIndex(skill, step)].color }}>
          <button type="button" className="skt-close" aria-label="Close" onClick={() => setSelected(null)}><svg width="14" height="14"><path d="M2 2L12 12M12 2L2 12" /></svg></button>
          <div className="skt-panel-top">
            <div>
              <input ref={title} className="skt-title" value={step.title} placeholder="Name this step" aria-label="Step name" spellCheck={false} onChange={e => edit(step.id, { title: e.target.value }, `t${step.id}`)}
                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); } if (e.key === "Tab" && !e.shiftKey && step.title.trim()) { e.preventDefault(); add(step.id, null); } }} />
              <p className="skt-sub">{skill.steps.find(x => x.id === step.parent)?.title || skill.name}</p>
            </div>
          </div>
          <button type="button" className="skt-wide" aria-pressed={step.done} onClick={() => toggle(step.id)}>{step.done ? "I know this" : "Mark as known"}</button>
          <textarea className="skt-input" rows={3} value={step.note} placeholder="Notes" aria-label="Notes" onChange={e => edit(step.id, { note: e.target.value }, `n${step.id}`)} />
          <div className="skt-row"><small>Colour</small>
            <div className="skt-tints" role="group" aria-label="Colour">
              {TINTS.map((m, i) => <button key={m.name} type="button" style={{ background: m.color }} aria-label={m.name} title={m.name} aria-pressed={colorIndex(skill, step) === i}
                onClick={() => commit(s => { const all = branch(s, step.id); return { ...s, steps: s.steps.map(x => x.id === step.id ? { ...x, color: i } : all.has(x.id) ? { ...x, color: null } : x) }; })} />)}
            </div>
          </div>
          <div className="skt-actions">
            <button type="button" onClick={() => add(step.id, null)}>Add next</button>
            {canFocus && <button type="button" onClick={() => onPractise(step.title)}>Practise</button>}
            <button type="button" className="is-danger" onClick={() => drop(step.id)}>Remove</button>
          </div>
        </aside>
      )}
      {selected === CORE && panel === CORE && <CorePanel skill={skill} today={today} canFocus={canFocus} commit={commit} onChange={onChange} onPractise={onPractise} onDelete={onDelete} onClose={() => setSelected(null)}
        onFit={() => requestAnimationFrame(() => canvas.current?.fit())} />}
    </div>
  );
}

/** The skill itself: its name, practice, and adding many steps at once. */
function CorePanel({ skill: s, today, canFocus, commit, onChange, onPractise, onDelete, onClose, onFit }: {
  skill: Skill; today: string; canFocus: boolean; commit: (f: (s: Skill) => Skill, tag?: string) => void; onChange: (f: (s: Skill) => Skill) => void;
  onPractise: (step?: string) => void; onDelete: () => void; onClose: () => void; onFit: () => void;
}) {
  const [outline, setOutline] = useState("");
  const [minutes, setMinutes] = useState("");
  const [all, setAll] = useState(false);
  const week = practiced(s, addDays(today, -6));
  const log = [...s.practice].sort((a, b) => b.day.localeCompare(a.day) || (b.focusAt ?? 0) - (a.focusAt ?? 0));
  const next = nextSteps(s)[0];
  return (
    <aside className="skt-panel" aria-label={s.name} style={{ ["--k" as string]: TINTS[0].color }}>
      <button type="button" className="skt-close" aria-label="Close" onClick={onClose}><svg width="14" height="14"><path d="M2 2L12 12M12 2L2 12" /></svg></button>
      <div style={{ paddingRight: 30 }}><input className="skt-title" value={s.name} placeholder="Name your skill" aria-label="Skill name" onChange={e => commit(x => ({ ...x, name: e.target.value }), "name")} />
      <p className="skt-sub">{practiced(s) ? `${hours(practiced(s))} practised${week ? `, ${hours(week)} this week` : ""}` : "No practice yet"}</p></div>
      {canFocus && <button type="button" className="skt-wide" onClick={() => onPractise(next?.title || undefined)}>{next?.title ? `Practise ${next.title}` : "Practise in Focus"}</button>}
      <form onSubmit={e => {
        e.preventDefault();
        const n = Math.round(Number(minutes));
        if (n > 0 && n <= 1440) { onChange(x => ({ ...x, practice: [...x.practice, { id: makeId(), day: today, minutes: n, what: "", focusAt: null }] })); setMinutes(""); }
      }}><input className="skt-input" type="number" min={1} max={1440} value={minutes} onChange={e => setMinutes(e.target.value)} placeholder="Minutes practised today" aria-label="Minutes practised today" /></form>
      {log.length > 0 && <ul className="skt-log">
        {(all ? log : log.slice(0, 3)).map(x => <li key={x.id}><time>{fromKey(x.day).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</time><span>{hours(x.minutes)}{x.what && ` · ${x.what}`}</span>
          <button type="button" className="mod-x" aria-label="Remove" onClick={() => onChange(y => ({ ...y, practice: y.practice.filter(z => z.id !== x.id), ignored: x.focusAt ? [...y.ignored, x.focusAt] : y.ignored }))}><X size={13} /></button></li>)}
      </ul>}
      {log.length > 3 && <button type="button" className="mod-back" onClick={() => setAll(v => !v)}>{all ? "Show less" : `Show all ${log.length}`}</button>}
      <textarea className="skt-input" rows={4} value={outline} onChange={e => setOutline(e.target.value)} aria-label="Add many steps" placeholder={"Add many steps, one per line.\nPut spaces in front to go further out:\n\nFirst step\n  What comes next"}
        onKeyDown={e => {
          if (e.key === "Tab" && !e.shiftKey && outline.trim()) { e.preventDefault(); const t = e.currentTarget, i = t.selectionStart; setOutline(outline.slice(0, i) + "  " + outline.slice(t.selectionEnd)); requestAnimationFrame(() => t.setSelectionRange(i + 2, i + 2)); }
        }} />
      {outline.trim() && <button type="button" className="skt-wide" onClick={() => { commit(x => addOutline(x, outline, null, makeId)); setOutline(""); onFit(); }}>Add to the tree</button>}
      <div className="skt-actions"><button type="button" className="is-danger" onClick={onDelete}>Delete skill</button></div>
    </aside>
  );
}
