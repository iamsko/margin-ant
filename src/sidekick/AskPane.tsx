// The Sidekick's "Ask" tab: talk to your Anthropic or OpenAI model while it sees the open note, the book page you are on,
// your selection and, if you allow it, every note you have. It can edit the note, make notes, quiz you, and point you to things.
import { makeTreeBoard } from "../board/tree";
import { addSkillTree } from "../mods/skillsAi";
import { BOARD_OPEN } from "../board/BoardHost";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowUp, Eye, EyeOff, Settings as Gear, Square, Trash2, X } from "lucide-react";
import {
  PROVIDERS, choices, failureText, maskKey, openReply, providerHost, readStream, splitPick,
  type AgentSettings, type Effort, type Provider, type Turn,
} from "../agent/agentModel";
import { applyEdit, buildContext, describeAction, keywords, splitEdits, takePointers, type Action, type Edit, type LibraryView, type Quiz } from "../agent/assist";
import { getTemplates, newTemplateId, saveTemplates } from "../lib/templates";
import { checkKey } from "../agent/keys";
import { getAgentSettings, saveAgentSettings, subscribeAgentSettings } from "../agent/settingsStore";
import { getBookContext, subscribeBookContext } from "../agent/liveContext";
import { getNote, searchNotes } from "../lib/api";
import { markdownToHtml } from "../lib/markdown";
import { keepPrivate, PRIVATE_TOKEN, redactPrivate } from "../lib/privateText";
import { listBooks } from "../reading/books";
import type { NoteSummary } from "../types";
import { cleanClip, noteEditor } from "./clip";

const chatKey = (noteId: string) => `marginant.sidekick.ask.${noteId}`;
const ALL_KEY = "marginant.ask.allnotes";

type Line = Turn & {
  thinking?: string; error?: boolean;
  /** What to show for the line when the full text carries extra detail for the model. */
  shown?: string;
  /** Edit and new-note cards: which have been applied or skipped, by position in the reply. */
  done?: Record<number, "applied" | "skipped" | "made">;
  /** Quiz answers: the option chosen, by position in the reply. */
  picked?: Record<number, number>;
};

function loadChat(noteId: string): Line[] {
  try {
    const raw = JSON.parse(localStorage.getItem(chatKey(noteId)) ?? "[]");
    return Array.isArray(raw) ? raw.filter((l: Line) => l && (l.role === "user" || l.role === "assistant") && typeof l.text === "string") : [];
  } catch { return []; }
}

export const EFFORTS: { value: Effort; label: string }[] = [
  { value: "off", label: "No thinking" }, { value: "low", label: "Think low" }, { value: "medium", label: "Think medium" }, { value: "high", label: "Think high" },
];

/** The selected words as the AI may see them: private words become [private]. */
function selectedForAi(range: Range): string {
  const inside = (n: Node) => (n.nodeType === Node.ELEMENT_NODE ? (n as Element) : n.parentElement)?.closest("[data-private]");
  if (inside(range.commonAncestorContainer)) return PRIVATE_TOKEN;
  const frag = range.cloneContents();
  // The buttons on a chosen picture or gallery are not words of the note.
  const controls = frag.querySelectorAll("[role=toolbar], .note-pic-readout");
  controls.forEach(el => el.remove());
  // A partly selected private span comes along whole as an element, so this catches it too.
  if (!controls.length && !frag.querySelector("[data-private]") && !inside(range.startContainer) && !inside(range.endContainer)) return range.toString();
  frag.querySelectorAll("[data-private]").forEach(el => el.replaceWith(PRIVATE_TOKEN));
  frag.querySelectorAll("p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, tr, br").forEach(el => el.after("\n"));
  return frag.textContent ?? "";
}

/** The words selected in the note, kept after a click elsewhere (such as in this tab) clears the real selection. Private words are never kept. */
function useNoteSelection(noteId: string) {
  const [words, setWords] = useState("");
  useEffect(() => {
    setWords("");
    const read = () => {
      const sel = window.getSelection();
      const editor = noteEditor();
      if (!sel || sel.isCollapsed || !sel.rangeCount || !editor || !editor.contains(sel.getRangeAt(0).commonAncestorContainer)) return;
      const text = selectedForAi(sel.getRangeAt(0)).trim();
      if (text) setWords(text.slice(0, 20_000));
    };
    document.addEventListener("selectionchange", read);
    return () => document.removeEventListener("selectionchange", read);
  }, [noteId]);
  return [words, setWords] as const;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A reply's words as the notes show them, with pointers turned into buttons. */
export function Prose({ text, onPoint }: { text: string; onPoint?: (kind: "note" | "book", id: string) => void }) {
  const html = useMemo(() => {
    if (!onPoint) return cleanClip(markdownToHtml(text).replace(/<img\b[^>]*>/gi, ""));
    const { text: marked, pointers } = takePointers(text);
    return cleanClip(markdownToHtml(marked)).replace(/⟦(\d+)⟧/g, (_all, n: string) => {
      const p = pointers[Number(n)];
      return p ? `<a class="ask-point" data-kind="${p.kind}" data-id="${esc(p.id)}" role="button" tabindex="0">${esc(p.title)}</a>` : "";
    });
  }, [text, !!onPoint]);
  const click = (e: React.MouseEvent | React.KeyboardEvent) => {
    if ("key" in e && e.key !== "Enter" && e.key !== " ") return;
    const el = (e.target as HTMLElement).closest<HTMLElement>(".ask-point");
    if (el) { e.preventDefault(); onPoint?.(el.dataset.kind as "note" | "book", el.dataset.id!); }
  };
  return <div className="ask-prose folio-prose" onClick={click} onKeyDown={click}><div className="ProseMirror" dangerouslySetInnerHTML={{ __html: html }} /></div>;
}

export function AskPane({ onRoom, noteId, noteTitle, getMarkdown, setMarkdown, allNotes, folders, onOpenNote, onOpenBook, onCreateNote, onAction }: {
  noteId: string; noteTitle: string;
  getMarkdown: () => string | null;
  setMarkdown: (md: string) => void;
  allNotes: NoteSummary[];
  /** Opens one of the app's rooms, for the page the helper has just filled. */
  onRoom?: (room: string) => void;
  folders: { name: string; space: string; current?: boolean }[];
  onOpenNote: (id: string) => void;
  onOpenBook: (id: string) => void;
  onCreateNote: (title: string, md: string) => Promise<void>;
  /** Does an action that needs the rest of the app (notes, folders, theme). It throws with a reason if it cannot. */
  onAction: (action: Action) => Promise<void>;
}) {
  const settings = useSyncExternalStore(subscribeAgentSettings, getAgentSettings);
  const [lines, setLines] = useState<Line[]>(() => loadChat(noteId));
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<"chat" | "settings">("chat");
  const [problem, setProblem] = useState<Record<string, string>>({});
  const [everything, setEverything] = useState(() => { try { return localStorage.getItem(ALL_KEY) === "1"; } catch { return false; } });
  const [selected, clearSelected] = useNoteSelection(noteId);
  const book = useSyncExternalStore(subscribeBookContext, getBookContext);
  const stop = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const before = useRef<Record<string, string>>({});
  const loadedFor = useRef(noteId);

  // Each note keeps its own conversation.
  useEffect(() => { stop.current?.abort(); loadedFor.current = noteId; setLines(loadChat(noteId)); setProblem({}); before.current = {}; }, [noteId]);
  useEffect(() => {
    if (loadedFor.current !== noteId) return;
    try { localStorage.setItem(chatKey(noteId), JSON.stringify(lines.slice(-100))); } catch { /* not saved */ }
  }, [lines, noteId]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [lines]);
  useEffect(() => () => stop.current?.abort(), []);

  const save = saveAgentSettings;
  const flip = () => setEverything(v => { const n = !v; try { localStorage.setItem(ALL_KEY, n ? "1" : "0"); } catch { /* not saved */ } return n; });
  const options = useMemo(() => choices(settings), [settings]);
  const current = options.find(o => o.value === settings.pick) ?? options[0];
  const effortNow = current ? settings.settings[current.provider].effort : "off";
  const setEffort = (effort: Effort) => {
    if (!current) return;
    save({ ...settings, settings: { ...settings.settings, [current.provider]: { ...settings.settings[current.provider], effort } } });
  };

  /** The notes and books the helper may read for this question. */
  async function gather(question: string): Promise<LibraryView> {
    const notes = allNotes.slice(0, 400).map(n => ({ id: n.id, title: n.title, where: `${n.space_name} / ${n.folder_name}` }));
    let ids: string[] = [];
    if (allNotes.length <= 8) ids = allNotes.map(n => n.id);
    else {
      const terms = keywords(question);
      const hits = new Set<string>();
      const run = async (q: string) => { try { for (const r of await searchNotes(q)) hits.add(r.note_id); } catch { /* search failed */ } };
      if (terms.length) await run(terms.join(" "));
      if (hits.size < 4) for (const t of terms.slice(0, 4)) await run(t);
      ids = [...hits];
    }
    ids = ids.filter(id => id !== noteId).slice(0, 6);
    const found = (await Promise.all(ids.map(async id => {
      try {
        const n = await getNote(id);
        // Hidden before cutting, so a cut can never split a private span and leak its start.
        const plain = /data-private/i.test(n.content_html || "") ? "" : n.content_text || "";
        return { id, title: n.title, text: redactPrivate(n.content_md || plain).slice(0, 3000) };
      } catch { return null; }
    }))).filter((f): f is NonNullable<typeof f> => !!f);
    const books = (await listBooks().catch(() => [])).map(b => ({ id: b.id, title: b.title, author: b.author ?? "" }));
    return { notes, found, books };
  }

  async function sendText(text: string, shown?: string) {
    if (!text.trim() || busy || !current) return;
    const sel = splitPick(current.value)!;
    const bookNow = getBookContext();
    setBusy(true);
    const library = everything ? await gather(text) : null;
    const system = buildContext(settings.settings[sel.provider].system, {
      note: noteId ? { title: noteTitle, markdown: getMarkdown() ?? "", selection: selected } : null,
      book: bookNow ? { title: bookNow.title, place: bookNow.place, text: bookNow.readText(), selection: bookNow.selection } : null,
      library,
      templates: getTemplates().map(t => ({ name: t.name, md: t.md })),
      folders,
    });
    const turns: Line[] = [...lines.filter(l => !l.error), { role: "user", text, ...(shown ? { shown } : {}) }];
    setLines([...turns, { role: "assistant", text: "" }]);
    setDraft("");
    const ctl = new AbortController();
    stop.current = ctl;
    const set = (patch: (l: Line) => Line) => setLines(prev => prev.map((l, i) => (i === prev.length - 1 ? patch(l) : l)));
    try {
      const res = await openReply(sel.provider, sel.model, settings.keys[sel.provider], { ...settings.settings[sel.provider], system }, turns, ctl.signal);
      await readStream(sel.provider, res.body!, piece =>
        set(l => piece.kind === "text" ? { ...l, text: l.text + piece.text } : { ...l, thinking: (l.thinking ?? "") + piece.text }));
      set(l => (l.text || l.thinking ? l : { ...l, text: "(empty reply)", error: true }));
    } catch (err) {
      if (ctl.signal.aborted) set(l => (l.text ? l : { ...l, text: "Stopped.", error: true }));
      else { const why = failureText(sel.provider, err); set(l => ({ ...l, text: l.text ? `${l.text}\n\n— ${why}` : why, error: !l.text })); }
    } finally { setBusy(false); stop.current = null; }
  }

  const patchLine = (line: number, patch: (l: Line) => Line) => setLines(prev => prev.map((l, i) => (i === line ? patch(l) : l)));
  const mark = (line: number, k: number, state: "applied" | "skipped" | "made" | undefined) =>
    patchLine(line, l => { const done = { ...(l.done ?? {}) }; if (state) done[k] = state; else delete done[k]; return { ...l, done }; });

  function apply(line: number, k: number, edit: Edit) {
    const key = `${line}:${k}`;
    const md = getMarkdown();
    if (md === null) { setProblem(p => ({ ...p, [key]: "No note is open." })); return; }
    const done = applyEdit(md, edit);
    if (!done.ok) { setProblem(p => ({ ...p, [key]: done.why })); return; }
    before.current[key] = md;
    setProblem(p => { const { [key]: _gone, ...rest } = p; return rest; });
    setMarkdown(done.md);
    mark(line, k, "applied");
  }
  function undo(line: number, k: number) {
    const key = `${line}:${k}`;
    const old = before.current[key];
    if (old === undefined) { setProblem(p => ({ ...p, [key]: "Cannot undo after the app was reloaded. Use the note's history." })); return; }
    setMarkdown(old);
    delete before.current[key];
    mark(line, k, undefined);
  }
  async function make(line: number, k: number, title: string, md: string) {
    const key = `${line}:${k}`;
    try { await onCreateNote(title, md); mark(line, k, "made"); setProblem(p => { const { [key]: _gone, ...rest } = p; return rest; }); }
    catch (err) { setProblem(p => ({ ...p, [key]: err instanceof Error ? err.message : "Could not make the note." })); }
  }
  /** Does one action. Templates are handled here; everything else goes to the app. */
  async function act(line: number, k: number, a: Action) {
    const key = `${line}:${k}`;
    try {
      if (a.do.startsWith("folder.") && !everything) throw new Error("Switch on All notes to let me change folders.");
      const find = (name: string) => {
        const hit = getTemplates().find(t => t.name.trim().toLowerCase() === name.trim().toLowerCase());
        if (!hit) throw new Error(`There is no template called “${name}”.`);
        return hit;
      };
      // The helper sees private words in templates as [private]; a rewrite must keep them or is refused.
      const kept = (before: string, md: string) => { const r = keepPrivate(before, md); if (!r.ok) throw new Error(r.why); return r.md; };
      if (a.do === "template.create") {
        const list = getTemplates();
        const same = list.find(t => t.name.trim().toLowerCase() === a.name.trim().toLowerCase());
        const md = same ? kept(same.md, a.md) : a.md;
        saveTemplates([...list.filter(t => t !== same), { id: newTemplateId(), name: a.name.trim(), md: md.replace(/\s+$/, "") + "\n" }]);
      } else if (a.do === "template.edit") {
        const t = find(a.name);
        const md = kept(t.md, a.md);
        saveTemplates(getTemplates().map(x => (x.id === t.id ? { ...x, name: (a.newName ?? x.name).trim(), md: md.replace(/\s+$/, "") + "\n" } : x)));
      } else if (a.do === "template.delete") {
        const t = find(a.name);
        saveTemplates(getTemplates().filter(x => x.id !== t.id));
      } else if (a.do === "template.insert") {
        const t = find(a.name);
        const md = getMarkdown();
        if (md === null) throw new Error("No note is open.");
        const done = applyEdit(md, { find: "", replace: t.md.replace(/\s+$/, "") });
        if (done.ok) setMarkdown(done.md);
      } else if (a.do === "skill.tree") {
        await addSkillTree(a.name, a.nodes);
        onRoom?.("skills");
      } else if (a.do === "board.tree") {
        const id = await makeTreeBoard(a.title, a.nodes);
        window.dispatchEvent(new CustomEvent(BOARD_OPEN, { detail: { id } }));
      } else if (a.do === "board.add") {
        const html = `<p>${esc(a.text).replace(/\n/g, "<br>")}</p>`;
        // Same message the note's right-click menu sends to put words on the board (see SIDEKICK_OPEN).
        window.dispatchEvent(new CustomEvent("marginant:sidekick-open", { detail: { text: a.text, html, width: 300 } }));
      } else if (a.do === "note.create") {
        const md = a.template ? find(a.template).md : a.md;
        await onAction({ ...a, md, template: undefined });
      } else await onAction(a);
      mark(line, k, "made");
      setProblem(p => { const { [key]: _gone, ...rest } = p; return rest; });
    } catch (err) { setProblem(p => ({ ...p, [key]: err instanceof Error ? err.message : "That did not work." })); }
  }
  const point = (kind: "note" | "book", id: string) => (kind === "note" ? onOpenNote(id) : onOpenBook(id));

  const answered = lines.flatMap(l => (l.role === "assistant" ? splitEdits(l.text).flatMap((s, k) => (s.kind === "quiz" && l.picked?.[k] !== undefined ? [l.picked[k] === s.quiz.answer] : [])) : []));
  const lastAssistant = lines.length - 1;
  /** Cards in the newest reply that still wait for a press. */
  const waiting = lastAssistant >= 0 && lines[lastAssistant].role === "assistant" && !lines[lastAssistant].error
    ? splitEdits(lines[lastAssistant].text).flatMap((s, k) => (s.kind === "action" || s.kind === "note" || s.kind === "edit") && !lines[lastAssistant].done?.[k] ? [{ k, s }] : [])
    : [];
  const [allowing, setAllowing] = useState(false);
  /** Does every waiting card in order, so the person does not press each one. A card that fails shows its problem and the rest carry on. */
  async function allowAll() {
    const line = lastAssistant;
    setAllowing(true);
    try {
      for (const { k, s } of waiting) {
        if (s.kind === "action") await act(line, k, s.action);
        else if (s.kind === "note") await make(line, k, s.title, s.md);
        else apply(line, k, s.edit);
        await new Promise(r => window.setTimeout(r, 120));
      }
    } finally { setAllowing(false); }
  }
  const choose = (line: number, k: number, i: number) => patchLine(line, l => ({ ...l, picked: { ...(l.picked ?? {}), [k]: i } }));
  const nextQuestion = (quiz: Quiz, i: number) =>
    void sendText(`Next question. (My last answer: "${quiz.options[i]}", which was ${i === quiz.answer ? "right" : `wrong; the right one was "${quiz.options[quiz.answer]}"`}.)`, "Next question");

  // Read after render: getMarkdown can flush the editor's state, which must not happen mid-render.
  const [hasNoteText, setHasNoteText] = useState(false);
  useEffect(() => { setHasNoteText(!!(getMarkdown() ?? "").trim()); }, [getMarkdown, noteId, lines.length]);
  const starters = [
    ...(hasNoteText ? [{ label: "Quiz me on this note", text: "Quiz me on this note." }, { label: "Summarise this note", text: "Summarise this note in a few lines." }] : []),
    ...(book ? [{ label: "Quiz me on this page", text: "Quiz me on this page of the book." }] : []),
    ...(everything ? [{ label: "Find something in my notes", text: "" }] : []),
  ];

  if (view === "settings") return <KeySettings settings={settings} onSave={save} onDone={() => setView("chat")} />;
  const noKey = !options.length;
  const place = book ? `${book.title}${book.place ? `, ${book.place}` : ""}` : "";
  return (
    <section className="ask" aria-label="Ask AI">
      <div className="ask-top">
        <span className="ask-model">{current ? current.model : "No model yet"}</span>
        <button type="button" role="switch" aria-checked={everything} className="ask-switch" onClick={flip} data-testid="ask-all-notes"
          title={everything ? "It can read all your notes. Click to stop." : "It only sees what is open. Click to let it read all your notes."}>
          <i /> <span>All notes</span>
        </button>
        <button type="button" className="ask-quiet" onClick={() => setView("settings")} aria-label="AI settings" title="API keys and models" data-testid="ask-settings"><Gear size={15} /></button>
      </div>
      <div className="ask-scroll">
        {lines.length === 0 && (
          <div className="ask-empty">
            {noKey
              ? <p>Add your API key first: press the gear at the top, paste a key for Anthropic, OpenAI or both, and your models appear here.</p>
              : <>
                <p>Ask about this note{book ? " or the page you are on" : ""}. {everything ? "It can read all your notes." : "Switch on All notes to let it search the rest."}</p>
                {starters.length > 0 && <ul className="ask-starters">{starters.map(s => (
                  <li key={s.label}><button type="button" onClick={() => { if (s.text) void sendText(s.text); else { setDraft("Where did I write about "); box.current?.focus(); } }}>{s.label}</button></li>
                ))}</ul>}
              </>}
          </div>
        )}
        {lines.map((l, i) => (
          <article key={i} className={`ask-line is-${l.role}${l.error ? " is-error" : ""}`}>
            {l.thinking && <details className="ask-think"><summary>Thinking</summary><p>{l.thinking}</p></details>}
            {l.role === "user" ? <div className="ask-text">{l.shown ?? l.text}</div> : (
              <>
                {!l.text && busy && i === lines.length - 1 && <div className="ask-text"><span className="ask-dots" aria-label="Thinking">…</span></div>}
                {splitEdits(l.text).map((s, k) => {
                  const key = `${i}:${k}`;
                  const state = l.done?.[k];
                  if (s.kind === "text") return l.error ? <div key={k} className="ask-text">{s.text}</div> : <Prose key={k} text={s.text} onPoint={point} />;
                  if (s.kind === "pending") return <div key={k} className="ask-card is-pending">Writing…</div>;
                  if (s.kind === "quiz") {
                    const picked = l.picked?.[k];
                    return (
                      <div key={k} className="ask-quiz">
                        {answered.length > 0 && <small>{answered.filter(Boolean).length} of {answered.length} right</small>}
                        <p>{s.quiz.question}</p>
                        <ul>{s.quiz.options.map((o, n) => (
                          <li key={n}><button type="button" disabled={picked !== undefined} onClick={() => choose(i, k, n)}
                            data-state={picked === undefined ? undefined : n === s.quiz.answer ? "right" : n === picked ? "wrong" : "dim"}>
                            <b>{String.fromCharCode(65 + n)}</b><span>{o}</span></button></li>
                        ))}</ul>
                        {picked !== undefined && (
                          <div className="ask-why">
                            <p><strong>{picked === s.quiz.answer ? "Right." : "Not quite."}</strong> {s.quiz.why}</p>
                            {i === lastAssistant && !busy && <button type="button" onClick={() => nextQuestion(s.quiz, picked)}>Next question</button>}
                          </div>
                        )}
                      </div>
                    );
                  }
                  if (s.kind === "action") return (
                    <div key={k} className="ask-card ask-action" data-state={state}>
                      <b>{describeAction(s.action)}</b>
                      {"md" in s.action && <pre>{s.action.md}</pre>}
                      {"text" in s.action && <pre>{s.action.text}</pre>}
                      <div className="ask-card-bar">
                        {state === "made" ? <span>Done</span>
                          : state === "skipped" ? <><span>Skipped</span><button type="button" onClick={() => mark(i, k, undefined)}>Reconsider</button></>
                          : <><button type="button" className="ask-apply" disabled={busy} onClick={() => void act(i, k, s.action)}>Do it</button>
                              <button type="button" onClick={() => mark(i, k, "skipped")}>Skip</button></>}
                        {problem[key] && <span className="ask-problem" role="alert">{problem[key]}</span>}
                      </div>
                    </div>
                  );
                  if (s.kind === "note") return (
                    <div key={k} className="ask-card" data-state={state}>
                      <b>{s.title}</b>
                      <pre>{s.md}</pre>
                      <div className="ask-card-bar">
                        {state === "made" ? <span>Made, and open now</span> : <button type="button" className="ask-apply" disabled={busy} onClick={() => void make(i, k, s.title, s.md)}>Make this note</button>}
                        {problem[key] && <span className="ask-problem" role="alert">{problem[key]}</span>}
                      </div>
                    </div>
                  );
                  return (
                    <div key={k} className="ask-card ask-edit" data-state={state}>
                      {s.edit.find ? <del>{s.edit.find}</del> : <small>Add to the end of the note</small>}
                      <ins>{s.edit.replace}</ins>
                      <div className="ask-card-bar">
                        {state === "applied" ? <><span>Applied</span><button type="button" onClick={() => undo(i, k)}>Undo</button></>
                          : state === "skipped" ? <><span>Skipped</span><button type="button" onClick={() => mark(i, k, undefined)}>Reconsider</button></>
                          : <><button type="button" className="ask-apply" disabled={busy} onClick={() => apply(i, k, s.edit)}>Apply to note</button>
                              <button type="button" onClick={() => mark(i, k, "skipped")}>Skip</button></>}
                        {problem[key] && <span className="ask-problem" role="alert">{problem[key]}</span>}
                      </div>
                    </div>
                  );
                })}
              </>
            )}
          </article>
        ))}
        <div ref={end} />
      </div>

      {waiting.length > 1 && !busy && (
        <div className="ask-allow">
          <span>{waiting.length} things waiting</span>
          <button type="button" className="ask-apply" disabled={allowing} onClick={() => void allowAll()} data-testid="ask-allow-all">{allowing ? "Working…" : "Allow all"}</button>
        </div>
      )}
      <form className="ask-compose" onSubmit={e => { e.preventDefault(); void sendText(draft.trim()); }}>
        <div className="ask-sees" aria-label="What the AI can see">
          <span className="ask-chip" title="The whole open note is sent with each message">Note: {noteTitle || "Untitled"}</span>
          {book && <span className="ask-chip" title="The text of the page you are on is sent with each message">Book: {place}</span>}
          {everything && <span className="ask-chip" title="It can search and read every note you have">All notes</span>}
          {selected && <button type="button" className="ask-chip is-selection" onClick={() => clearSelected("")} title="Stop sending these words">
            Selected: “{selected.length > 28 ? `${selected.slice(0, 28)}…` : selected}” <X size={11} /></button>}
        </div>
        <textarea ref={box} value={draft} rows={2} disabled={!current} aria-label="Message"
          placeholder={!current ? "Add an API key first" : selected ? "Ask about the selected words…" : "Ask, or tell it what to do…"}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void sendText(draft.trim()); } }} />
        <div className="ask-bar">
          <select aria-label="Model" value={current?.value ?? ""} disabled={noKey} onChange={e => save({ ...settings, pick: e.target.value })}>
            {noKey && <option value="">No model</option>}
            {PROVIDERS.map(p => {
              const group = options.filter(o => o.provider === p.id);
              return group.length ? <optgroup key={p.id} label={p.name}>{group.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup> : null;
            })}
          </select>
          <select aria-label="Thinking" title="How hard the model thinks before it answers" value={effortNow} disabled={!current} onChange={e => setEffort(e.target.value as Effort)}>
            {EFFORTS.map(e => <option key={e.value} value={e.value}>{e.label}</option>)}
          </select>
          <span className="ask-spacer" />
          {lines.length > 0 && !busy && <button type="button" className="ask-quiet" onClick={() => setLines([])} title="Start a new chat" aria-label="New chat"><Trash2 size={14} /></button>}
          {busy
            ? <button type="button" className="ask-send" onClick={() => stop.current?.abort()} aria-label="Stop"><Square size={13} fill="currentColor" /></button>
            : <button type="submit" className="ask-send" disabled={!draft.trim() || !current} aria-label="Send"><ArrowUp size={16} /></button>}
        </div>
      </form>
    </section>
  );
}

/** One box per provider to paste an API key. Saving checks the key and loads the models it can use. */
export function KeySettings({ settings, onSave, onDone }: { settings: AgentSettings; onSave: (s: AgentSettings) => void; onDone: () => void }) {
  return (
    <section className="ask" aria-label="AI settings">
      <div className="ask-top">
        <strong>API keys</strong>
        <button type="button" className="ask-done" onClick={onDone}>Done</button>
      </div>
      <div className="ask-scroll">
        <p className="ask-hint">Save checks your key with the server shown below. Keys are encrypted on this computer and shared across Notes, Agent, PDF and Writer.</p>
        {PROVIDERS.map(p => <KeyBox key={p.id} provider={p.id} name={p.name} hint={p.keyHint} settings={settings} onSave={onSave} />)}
      </div>
    </section>
  );
}

function KeyBox({ provider, name, hint, settings, onSave }: { provider: Provider; name: string; hint: string; settings: AgentSettings; onSave: (s: AgentSettings) => void }) {
  const key = settings.keys[provider];
  const [typed, setTyped] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ good: boolean; text: string } | null>(null);

  async function saveKey() {
    const k = typed.trim();
    if (!k || busy) return;
    setBusy(true); setNote(null);
    const next: AgentSettings = { ...settings, keys: { ...settings.keys, [provider]: k } };
    const result = await checkKey(provider, k, next);
    const latest = getAgentSettings();
    if (latest.keys[provider] !== key || latest.settings[provider].endpoint !== settings.settings[provider].endpoint) {
      setBusy(false);
      setNote({ good: false, text: "The key or server changed elsewhere. Review it before saving again." });
      return;
    }
    const models = result.ok ? result.models : latest.models[provider];
    const saved: AgentSettings = { ...latest, keys: { ...latest.keys, [provider]: k }, models: { ...latest.models, [provider]: models } };
    // Make the first model of a newly added key the one in use, if nothing is picked yet.
    if (!choices(saved).some(o => o.value === saved.pick)) saved.pick = `${provider}:${models[0]}`;
    onSave(saved);
    setTyped(""); setShow(false); setBusy(false);
    setNote(result.ok ? { good: true, text: `Saved. The key works: ${result.models.length} models found.` } : { good: false, text: `Saved, but it could not be checked. ${result.why}` });
  }
  function remove() {
    onSave({ ...settings, keys: { ...settings.keys, [provider]: "" }, pick: settings.pick.startsWith(`${provider}:`) ? "" : settings.pick });
    setNote(null);
  }
  return (
    <div className="ask-key" data-provider={provider}>
      <label htmlFor={`ask-key-${provider}`}>{name} · {providerHost(provider, settings.settings[provider])}</label>
      {key && <div className="ask-key-saved"><code>{maskKey(key)}</code><button type="button" onClick={remove}>Remove</button></div>}
      <div className="ask-key-row">
        <input id={`ask-key-${provider}`} type={show ? "text" : "password"} value={typed} autoComplete="off" spellCheck={false}
          placeholder={key ? "Paste a new key to replace it" : `Paste your key (${hint})`}
          onChange={e => setTyped(e.target.value)} onKeyDown={e => { if (e.key === "Enter") void saveKey(); }} />
        <button type="button" className="ask-quiet" aria-label={show ? "Hide key" : "Show key"} onClick={() => setShow(v => !v)}>{show ? <EyeOff size={14} /> : <Eye size={14} />}</button>
        <button type="button" className="ask-apply ask-save" disabled={!typed.trim() || busy} onClick={() => void saveKey()}>{busy ? "Checking…" : "Save"}</button>
      </div>
      {note && <p className={`ask-note${note.good ? "" : " is-bad"}`} role="status">{note.text}</p>}
    </div>
  );
}
