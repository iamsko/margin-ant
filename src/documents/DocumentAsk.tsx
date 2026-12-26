import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ArrowUp, Check, ChevronRight, FilePenLine, FileText, PenLine, Settings, Square, Trash2, Undo2 } from "lucide-react";
import { choices, providerHost, PROVIDERS, type Effort } from "../agent/agentModel";
import { getAgentSettings, saveAgentSettings, subscribeAgentSettings } from "../agent/settingsStore";
import { EFFORTS, KeySettings, Prose } from "../sidekick/AskPane";
import type { DocumentBridge } from "./documentBridge";
import { changeLabels, type Change, type DocumentStatus, type Operation } from "./sidekickModel";
import { useDocumentChat } from "./useDocumentChat";

type Props = { bridge: DocumentBridge; file: DocumentStatus; incoming: string; consumed: () => void };

export function DocumentAsk({ bridge, file, incoming, consumed }: Props) {
  const settings = useSyncExternalStore(subscribeAgentSettings, getAgentSettings);
  const models = choices(settings);
  const current = models.find(o => o.value === settings.pick) ?? models[0];
  const [configure, setConfigure] = useState(false);
  const history = bridge.history(file.docId);
  const [manual, setManual] = useState(!!history.manual);
  const pdf = bridge.kind === "pdf";
  const [op, setOp] = useState<Operation>(history.op ?? "insert");
  const [find, setFind] = useState(history.find ?? "");
  const { draft, setDraft: updateDraft, lines, run, undo, canUndo, busy, problem, stop, clear, answer } = useDocumentChat(bridge, file.docId);
  // Reopening a draft or changing credentials elsewhere must never turn a
  // local insertion into an AI request, or insert an AI question as content.
  const direct = draft && history.draftDirect !== undefined ? history.draftDirect : !current || manual;
  const disconnected = !direct && !current;
  const setDraft = (value: string) => {
    history.draftDirect = direct;
    updateDraft(value);
  };
  const scroll = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const Icon = pdf ? FileText : FilePenLine;
  const title = file.title || (pdf ? "Untitled PDF" : "Untitled document");
  const page = file.page ? `Page ${file.page}${file.pages ? " of " + file.pages : ""}` : "";
  const editAccess = pdf ? "Replace text, add text or comments and highlight passages" : "Write, revise and replace text in this document";
  useEffect(() => {
    if (!incoming) return;
    setDraft(draft ? draft + "\n\n" + incoming : incoming);
    setConfigure(false);
    consumed();
    input.current?.focus();
  }, [incoming]); // An explicit transfer from the board, once per request.
  useEffect(() => {
    const el = scroll.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, busy, problem]);
  if (configure) return <KeySettings settings={settings} onSave={saveAgentSettings} onDone={() => setConfigure(false)} />;

  function send() {
    if (!draft.trim() || busy || disconnected || (direct && op === "replace" && !find.trim())) return;
    const change: Change | undefined = !direct ? undefined : op === "highlight" ? { op, find: draft.trim(), page: file.page } :
      op === "replace" ? { op, find, text: draft, page: file.page } : { op, text: draft, page: file.page };
    void run(draft, current, change);
  }

  const prompts = pdf ? [
    ["Summarize this PDF", "Summarize this PDF with page references. Mention if only part of the file is available."],
    ["Highlight key points", `Highlight the three most important short phrases on page ${file.page ?? 1}.`],
    ["Add a summary comment", `Add a short comment summarizing page ${file.page ?? 1} near the top left of that page.`],
  ] : [
    ["Polish the wording", "Improve the wording of the selection, or fix the first awkward sentence if nothing is selected. Preserve meaning and formatting."],
    ["Continue writing", "Continue the document with a short paragraph in the same style at the end."],
    ["Summarize this document", "Summarize this document in three bullet points here in chat."],
  ];
  const submit = direct ? (op === "insert" ? "Insert text" : op === "append" ? "Append text" :
    op === "comment" ? "Add comment" : op === "highlight" ? "Highlight text" : "Replace text") : "Send";
  return <section className="ask doc-ask" aria-label="Document assistant">
    <div className="doc-ask-file">
      <Icon size={15} />
      <span title={title}>{title}</span>
      {page && <small>{page}</small>}
      <button type="button" className="ask-quiet" onClick={() => setConfigure(true)}
        aria-label="AI settings" title="AI settings" disabled={!!busy}><Settings size={15} /></button>
    </div>
    <div className="ask-scroll" ref={scroll} role="log" aria-label="Conversation">
      {!lines.length && <div className="doc-ask-empty">
        <h3>{direct ? (pdf ? "Write on the page" : "Write in your document") : "How can I help?"}</h3>
        <p>{direct
          ? (pdf ? "Add text or a comment near the top left of this page. You can move it in the editor." :
            "Click where you want to write, or select a passage to replace it. Enter your text below.")
          : "Ask a question or describe a change. Sidekick edits this file directly. You can undo its changes."}</p>
        {!current && <button type="button" className="doc-connect" onClick={() => setConfigure(true)}>Connect an AI model <ChevronRight size={14} /></button>}
        {!direct && current && <ul className="doc-prompts">{prompts.map(([label, prompt]) =>
          <li key={label}><button type="button" onClick={() => void run(prompt, current)}>{label}<ChevronRight size={14} /></button></li>)}</ul>}
      </div>}
      {lines.map((line, i) => <article key={i} className={`ask-line is-${line.role}`}>
        {line.partial && <small className="ask-hint">Only part of the file or selection fits in this request.</small>}
        {line.thinking && <details className="ask-think"><summary>Thinking</summary><p>{line.thinking}</p></details>}
        {line.role === "user" ? <div className="ask-text">{line.text}</div> : <>
          {line.text && <Prose text={line.text} />}
          {busy && i === lines.length - 1 && !line.text && !line.edits &&
            <span className="ask-dots" role="status">{busy === "reading" ? "Reading…" : busy === "editing" ? "Editing…" : "Thinking…"}</span>}
          {line.edits?.map(({ change, undone }, n) => <details key={n} className="doc-change" data-undone={undone || undefined}>
            <summary>{undone ? <Undo2 size={13}/> : <Check size={14}/>}
              {undone ? "Undone" : changeLabels[change.op]}{change.page ? ` · Page ${change.page}` : ""}
            </summary>
            {change.find && <pre>{change.find}</pre>}
            {change.text && <pre>{change.text}</pre>}
          </details>)}
          {line.quiz && <div className="ask-quiz">
            <p>{line.quiz.question}</p>
            <ul>{line.quiz.options.map((option, n) => <li key={n}>
              <button type="button" disabled={line.answer !== undefined} onClick={() => answer(i, n)}
                data-state={line.answer === undefined ? undefined : n === line.quiz!.answer ? "right" : n === line.answer ? "wrong" : "dim"}>
                <b>{String.fromCharCode(65 + n)}</b>{option}
              </button>
            </li>)}</ul>
            {line.answer !== undefined && <div className="ask-why"><p>{line.quiz.why}</p></div>}
          </div>}
          {line.error && <p className="ask-problem" role="alert">{line.error}</p>}
          {line.error && !busy && i === lines.length - 1 && lines[i-1]?.role === "user" &&
            <button type="button" className="doc-reuse" onClick={() => { setDraft(lines[i-1].text); input.current?.focus(); }}>Edit request</button>}
        </>}
      </article>)}
      {problem && <p className="ask-problem" role="alert">{problem}</p>}
    </div>
    <div className="doc-assist-actions">
      <span title={editAccess}><PenLine size={12} />{direct ? "Write directly" : disconnected ? "Model disconnected" : "Can edit"}</span>
      {canUndo && <button type="button" onClick={() => void undo()} disabled={!!busy}><Undo2 size={13}/>Undo</button>}
      {!!lines.length && <button type="button" title="Clear chat" aria-label="Clear chat" disabled={!!busy} onClick={clear}><Trash2 size={14} /></button>}
    </div>
    <form className="ask-compose" onSubmit={e => { e.preventDefault(); send(); }}>
      {direct && op === "replace" && <input type="text" className="doc-find" aria-label="Find text" placeholder="Exact words to replace" value={find} onChange={e => setFind(history.find = e.target.value)}/>}
      <textarea ref={input} rows={3} value={draft} aria-label={direct ? "Document text" : "Message"} disabled={!!busy}
        placeholder={direct ? (op === "replace" ? "Replacement text…" : op === "highlight" ? "Exact words to highlight…" : op === "comment" ? "Write a comment…" : "Text to insert…") : "Ask or edit this document…"}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
      <div className="ask-bar">
        {(current || disconnected) && <select aria-label="Model" value={direct ? "write" : current?.value ?? ""} disabled={!!busy}
          onChange={e => {
            history.draftDirect = history.manual = e.target.value === "write";
            setManual(history.manual);
            if (!history.manual) saveAgentSettings({ ...settings, pick: e.target.value });
          }}>
          {disconnected && <option value="" disabled>AI unavailable</option>}
          {PROVIDERS.map(p => {
            const group = models.filter(o => o.provider === p.id);
            return group.length ? <optgroup key={p.id} label={p.name}>{group.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</optgroup> : null;
          })}
          <option value="write">Write directly</option>
        </select>}
        {direct ? <select aria-label="Edit type" value={op} disabled={!!busy} onChange={e => setOp(history.op = e.target.value as Operation)}>
          <option value="insert">{pdf ? "Add text" : "At cursor"}</option>
          {!pdf && <option value="append">At end</option>}
          {pdf && <><option value="comment">Comment</option><option value="highlight">Highlight</option></>}
          <option value="replace">Replace text</option>
        </select> : current && <select aria-label="Thinking" value={settings.settings[current.provider].effort} disabled={!!busy}
          onChange={e => saveAgentSettings({ ...settings, settings: { ...settings.settings,
            [current.provider]: { ...settings.settings[current.provider], effort: e.target.value as Effort } } })}>
          {EFFORTS.map(e => <option key={e.value} value={e.value}>{e.label}</option>)}
        </select>}
        <span className="ask-spacer" />
        {busy ? <button type="button" className="ask-send" onClick={stop} aria-label="Stop" disabled={busy === "editing"}><Square size={12} fill="currentColor" /></button>
          : <button type="submit" aria-label={submit} className="ask-send" title={submit} disabled={disconnected || !draft.trim() || (direct && op === "replace" && !find.trim())}><ArrowUp size={17}/></button>}
      </div>
    </form>
    {!direct && <small className="doc-disclosure">{current
      ? `Sending shares this file’s text with ${providerHost(current.provider, settings.settings[current.provider])}.`
      : "Connect a model in AI settings or choose Write directly."}</small>}
  </section>;
}
