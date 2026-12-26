// The one row above a note. Every tool sits in a menu named after what it is for: Style, Format, Lists, Insert,
// Table (only inside a table), View and Note. BarMenu.tsx draws the menus.
import { useState, type ReactNode } from "react";
import type { ChainedCommands, Editor } from "@tiptap/react";
import {
  AlarmClock, ALargeSmall, AppWindow, ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, Bold, CalendarClock, ChevronLeft, ChevronRight, CheckSquare, Code, Columns2,
  Download, Eye, FileCode2, FileText, FolderInput, Heading, History, ImagePlus, Info, Italic, LayoutTemplate, Link2, List, ListChecks, ListOrdered, Lock, Maximize2,
  Minimize2, Minus, MoreHorizontal, Pilcrow, Plus, Printer, Quote, Redo2, Save, SquareSplitHorizontal, Table as TableIcon, TableProperties, Trash2, Type, Underline, Undo2,
} from "lucide-react";
import type { EditorMode } from "../types";
import { dateChoices } from "../lib/dateInsert";
import { describeDuration, parseDuration } from "../lib/timerTokens";
import { confirmRemoval } from "./HoldDelete";
import { BarItem, BarMenu, BarRule, MenuBar } from "./BarMenu";
import { PenPicker, type PenActions } from "./PenPicker";
import { TemplatesPanel } from "./TemplatesPanel";
import { ProcedureRun } from "./ProcedureRun";
import "../styles/note-tools.css";

export type SaveStatus = "saved" | "saving" | "dirty" | "error";

interface Props {
  editor: Editor | null;
  noteTitle: string;
  mode: EditorMode;
  onMode: (mode: EditorMode) => void;
  focusMode: boolean;
  onFocusMode: () => void;
  saveStatus: SaveStatus;
  onSave: () => void;
  /** Wraps the selected Markdown, when the note is shown as Markdown. */
  wrap: (before: string, after?: string, placeholder?: string) => void;
  pens: PenActions;
  onPrivate: () => void;
  onLink: () => void;
  onPicture: () => void;
  onTextLook: () => void;
  getMarkdown: () => string;
  setMarkdown: (md: string) => void;
  insertMarkdown: (md: string) => void;
  insertText: (text: string) => void;
  onOpenInWindow?: () => void;
  onOpenHistory?: () => void;
  onExportMarkdown?: () => void;
  onPrint: () => void;
  onMove?: () => void;
  onDelete?: () => void;
  /** The microphone. */
  voice?: ReactNode;
}

const TIMES = [60, 120, 300, 600, 900, 1800, 3600];
const I = 16;

export function NoteBar(p: Props) {
  const { editor, mode } = p;
  const source = mode === "markdown";
  const [templates, setTemplates] = useState(false);
  const [run, setRun] = useState(false);

  /** Is this in use where the cursor is? */
  const is = (name: string, attributes?: Record<string, unknown>) => !source && !!editor?.isActive(name, attributes);
  /** The same tool for both ways of writing: a change to the page, or marks in the Markdown. */
  const act = (rich: (chain: ChainedCommands) => ChainedCommands, ...markdown: [string, string?, string?]) => () => {
    if (source) p.wrap(...markdown);
    else if (editor) rich(editor.chain().focus()).run();
  };
  const level = [1, 2, 3].find((n) => is("heading", { level: n }));
  const kind = source ? "Text" : level ? ["Big heading", "Heading", "Small heading"][level - 1] : is("blockquote") ? "Quote" : is("codeBlock") ? "Code" : "Text";

  return (
    <header className="editor-bar" data-menu-bar data-testid="editor-toolbar">
      <MenuBar>
        {p.focusMode ? (
          <button type="button" className="focus-exit-pill" onClick={p.onFocusMode} title="Exit Focus Mode (Ctrl+\)" data-testid="focus-exit-btn">
            <Minimize2 size={12} /><span>Exit Focus</span>
          </button>
        ) : null}

        {editor ? <>
          <BarMenu id="style" name="Style of this line" label={kind} icon={<Type size={I} />} className="is-style" width={232}>
            {(close) => {
              const pick = (go: () => void) => () => { go(); close(); };
              return <>
                <BarItem icon={<Pilcrow size={I} />} on={kind === "Text" && !source} testId="toolbar-paragraph" onSelect={pick(act((c) => (is("blockquote") ? c.setParagraph().unsetBlockquote() : c.setParagraph()), "\n\n"))}>Text</BarItem>
                {([[1, "Big heading"], [2, "Heading"], [3, "Small heading"]] as const).map(([n, name]) => (
                  <div key={n} className="bar-step"><StyleItem n={n} on={level === n} name={name} onSelect={pick(act((c) => c.toggleHeading({ level: n }), `${"#".repeat(n)} `, "", name))} /></div>
                ))}
                <StyleItem on={is("blockquote")} name="Quote" onSelect={pick(act((c) => c.toggleBlockquote(), "> ", "", "Quote"))} />
                <BarRule />
                <BarItem icon={<ALargeSmall size={18} />} testId="toolbar-text-look" onSelect={pick(p.onTextLook)}>Fonts, sizes and colours</BarItem>
              </>;
            }}
          </BarMenu>

          <BarMenu id="format" name="Format words" label="Format" icon={<Bold size={I} />} active={["bold", "italic", "underline", "highlight", "privateText", "code"].some((m) => is(m))} width={330}>
            {() => <>
              <BarItem icon={<Bold size={I} />} on={is("bold")} hint="Ctrl B" testId="toolbar-bold" onSelect={act((c) => c.toggleBold(), "**", "**", "bold text")}>Bold</BarItem>
              <BarItem icon={<Italic size={I} />} on={is("italic")} hint="Ctrl I" testId="toolbar-italic" onSelect={act((c) => c.toggleItalic(), "*", "*", "italic text")}>Italic</BarItem>
              <BarItem icon={<Underline size={I} />} on={is("underline")} hint="Ctrl U" testId="toolbar-underline" onSelect={act((c) => c.toggleUnderline(), "<u>", "</u>", "underlined")}>Underline</BarItem>
              <BarItem icon={<Code size={I} />} on={is("code")} testId="toolbar-code" onSelect={act((c) => c.toggleCode(), "`", "`", "code")}>Code</BarItem>
              <BarItem icon={<Lock size={I} />} on={is("privateText")} hint="Hidden from AI" testId="toolbar-private" onSelect={p.onPrivate}>Private</BarItem>
              <BarRule />
              <PenPicker {...p.pens} />
            </>}
          </BarMenu>

          <BarMenu id="lists" name="Lists" label="Lists" icon={<List size={I} />} active={["bulletList", "orderedList", "taskList"].some((l) => is(l))} width={190}>
            {(close) => <>
              <BarItem icon={<List size={I} />} on={is("bulletList")} testId="toolbar-bullet-list" onSelect={() => { act((c) => c.toggleBulletList(), "- ", "", "List item")(); close(); }}>Bullets</BarItem>
              <BarItem icon={<ListOrdered size={I} />} on={is("orderedList")} testId="toolbar-ordered-list" onSelect={() => { act((c) => c.toggleOrderedList(), "1. ", "", "First item")(); close(); }}>Numbers</BarItem>
              <BarItem icon={<CheckSquare size={I} />} on={is("taskList")} testId="toolbar-checklist" onSelect={() => { act((c) => c.toggleTaskList(), "- [ ] ", "", "Task item")(); close(); }}>Checklist</BarItem>
            </>}
          </BarMenu>

          <BarMenu id="insert" name="Insert" label="Insert" icon={<Plus size={I} />} width={244}>
            {(close) => <InsertMenu {...p} act={act} close={close} inLink={is("link")} onTemplates={() => { setTemplates(true); close(); }} />}
          </BarMenu>

          {is("table") ? (
            <BarMenu id="table" name="This table" label="Table" icon={<TableIcon size={I} />} active width={226}>
              {(close) => {
                const remove = (question: string, go: (c: ChainedCommands) => ChainedCommands) => async () => { close(); if (await confirmRemoval(question)) go(editor.chain().focus()).run(); };
                const change = (go: (c: ChainedCommands) => ChainedCommands) => () => { go(editor.chain().focus()).run(); };
                return <>
                  <BarItem icon={<ArrowUpToLine size={I} />} testId="table-row-above" onSelect={change((c) => c.addRowBefore())}>Row above</BarItem>
                  <BarItem icon={<ArrowDownToLine size={I} />} testId="table-add-row" onSelect={change((c) => c.addRowAfter())}>Row below</BarItem>
                  <BarItem icon={<ArrowLeftToLine size={I} />} testId="table-col-left" onSelect={change((c) => c.addColumnBefore())}>Column on the left</BarItem>
                  <BarItem icon={<ArrowRightToLine size={I} />} testId="table-add-col" onSelect={change((c) => c.addColumnAfter())}>Column on the right</BarItem>
                  <BarRule />
                  <BarItem icon={<Heading size={I} />} testId="table-header-row" onSelect={change((c) => c.toggleHeaderRow())}>Heading row</BarItem>
                  <BarItem icon={<TableProperties size={I} />} testId="table-header-col" onSelect={change((c) => c.toggleHeaderColumn())}>Heading column</BarItem>
                  <BarItem icon={<SquareSplitHorizontal size={I} />} testId="table-merge" onSelect={change((c) => c.mergeOrSplit())}>Merge or split cells</BarItem>
                  <BarRule />
                  <BarItem icon={<Minus size={I} />} testId="table-delete-row" onSelect={remove("Delete table row?", (c) => c.deleteRow())}>Delete row</BarItem>
                  <BarItem icon={<Minus size={I} />} testId="table-delete-col" onSelect={remove("Delete table column?", (c) => c.deleteColumn())}>Delete column</BarItem>
                  <BarItem danger icon={<Trash2 size={I} />} testId="table-delete" onSelect={remove("Delete table and contents?", (c) => c.deleteTable())}>Delete table</BarItem>
                </>;
              }}
            </BarMenu>
          ) : null}

          <span className="editor-bar-rule" />
          <button type="button" className="bar-tool is-history" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!source && !editor.can().undo()} onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().undo().run()} data-testid="toolbar-undo"><Undo2 size={I} /></button>
          <button type="button" className="bar-tool is-history" title="Redo (Ctrl+Y)" aria-label="Redo" disabled={!source && !editor.can().redo()} onMouseDown={(e) => e.preventDefault()}
            onClick={() => editor.chain().focus().redo().run()} data-testid="toolbar-redo"><Redo2 size={I} /></button>
          {p.voice}
        </> : null}

        <span className="editor-bar-space" />

        <button type="button" className="ghost-btn editor-save-action" onClick={p.onSave} aria-label={p.saveStatus === "error" ? "Retry saving note" : "Save note"} aria-keyshortcuts="Control+S Meta+S"
          title="Save note (Ctrl+S / ⌘S)" data-testid="editor-save">
          <Save size={14} aria-hidden="true" />
          {/* The label keeps one width whatever it says, so typing never makes the bar above the note jump. */}
          <span className="save-status-box">
            <span className="save-status-sizer" aria-hidden="true">Save now</span>
            <span className="save-status-sizer" aria-hidden="true">Saving…</span>
            <span className={`save-status${p.saveStatus === "saving" ? " is-saving" : p.saveStatus === "error" ? " is-error" : ""}`} role="status" data-testid="save-status">
              {{ saving: "Saving…", dirty: "Save now", error: "Save failed · Retry", saved: "Saved" }[p.saveStatus]}
            </span>
          </span>
        </button>

        <BarMenu id="view" name="View" label="View" icon={<Eye size={I} />} active={mode !== "rich"} width={230}>
          {(close) => <>
            <BarItem icon={<FileText size={I} />} on={mode === "rich"} testId="editor-mode-rich" onSelect={() => { p.onMode("rich"); close(); }}>Page</BarItem>
            <BarItem icon={<FileCode2 size={I} />} on={mode === "markdown"} testId="editor-mode-markdown" onSelect={() => { p.onMode("markdown"); close(); }}>Markdown</BarItem>
            <BarItem icon={<Columns2 size={I} />} on={mode === "split"} testId="editor-mode-split" onSelect={() => { p.onMode("split"); close(); }}>Side by side</BarItem>
            <BarRule />
            <BarItem icon={p.focusMode ? <Minimize2 size={I} /> : <Maximize2 size={I} />} hint="Ctrl \" testId="editor-focus-btn" onSelect={() => { p.onFocusMode(); close(); }}>{p.focusMode ? "Leave focus mode" : "Focus mode"}</BarItem>
            {p.onOpenInWindow ? <BarItem icon={<AppWindow size={I} />} testId="editor-window-btn" onSelect={() => { p.onOpenInWindow!(); close(); }}>Open in its own window</BarItem> : null}
          </>}
        </BarMenu>

        <BarMenu id="note" name="This note" label="Note" icon={<MoreHorizontal size={I} />} width={236}>
          {(close) => {
            const pick = (go: () => void) => () => { close(); go(); };
            return <>
              <BarItem icon={<ListChecks size={I} />} testId="note-run-btn" onSelect={pick(() => setRun(true))}>Run the steps</BarItem>
              {p.onOpenHistory ? <BarItem icon={<History size={I} />} testId="editor-history-btn" onSelect={pick(p.onOpenHistory)}>Time machine</BarItem> : null}
              <BarRule />
              {p.onExportMarkdown ? <BarItem icon={<Download size={I} />} testId="export-markdown-btn" onSelect={pick(p.onExportMarkdown)}>Export as Markdown</BarItem> : null}
              <BarItem icon={<Printer size={I} />} testId="export-print-btn" onSelect={pick(p.onPrint)}>Print or save as PDF</BarItem>
              {p.onMove ? <BarItem icon={<FolderInput size={I} />} testId="editor-move-note-btn" onSelect={pick(p.onMove)}>Move to…</BarItem> : null}
              {p.onDelete ? <><BarRule /><BarItem danger icon={<Trash2 size={I} />} testId="editor-delete-note-btn" onSelect={pick(p.onDelete)}>Delete note</BarItem></> : null}
            </>;
          }}
        </BarMenu>
      </MenuBar>

      <TemplatesPanel open={templates} onClose={() => setTemplates(false)} noteTitle={p.noteTitle} getMarkdown={p.getMarkdown}
        onUse={(md) => { p.insertMarkdown(md); setTemplates(false); }} />
      {run ? <ProcedureRun title={p.noteTitle} getMarkdown={p.getMarkdown} setMarkdown={p.setMarkdown} onClose={() => setRun(false)} /> : null}
    </header>
  );
}

/** A kind of line, written the way it looks in a note. */
function StyleItem({ n, on, name, onSelect }: { n?: 1 | 2 | 3; on: boolean; name: string; onSelect: () => void }) {
  return (
    <button type="button" role="menuitemcheckbox" aria-checked={on} className={`bar-item ${n ? `is-h${n}` : "is-quote"}`} data-testid={n ? `toolbar-h${n}` : "toolbar-quote"} onClick={onSelect}>
      <span className="bar-item-icon" aria-hidden="true">{n ? <small>H{n}</small> : <Quote size={I} />}</span>
      <span className="bar-item-label">{name}</span>
    </button>
  );
}

type Act = (rich: (chain: ChainedCommands) => ChainedCommands, ...markdown: [string, string?, string?]) => () => void;

function InsertMenu(p: Props & { act: Act; close: () => void; inLink: boolean; onTemplates: () => void }) {
  const [step, setStep] = useState<"date" | "timer" | null>(null);
  const [returned, setReturned] = useState(false);
  const [custom, setCustom] = useState("");
  const [now] = useState(() => new Date());
  const source = p.mode === "markdown";
  const seconds = parseDuration(custom);
  const timer = (s: number) => { p.insertText(`{timer ${describeDuration(s)}} `); p.close(); };
  const back = (title: string) => <button type="button" className="bar-item bar-back" onClick={() => { setStep(null); setReturned(true); }}><span className="bar-item-icon"><ChevronLeft size={I} /></span><span className="bar-item-label">{title}</span></button>;

  if (step === "date") return (
    <div className="bar-step" key="date">
      {back("Date and time")}
      {dateChoices(now).map((c) => <BarItem key={c.id} onSelect={() => { p.insertText(c.text); p.close(); }}>{c.text}</BarItem>)}
    </div>
  );
  if (step === "timer") return (
    <div className="bar-step" key="timer">
      {back("Timer")}
      <div className="bar-times">{TIMES.map((s) => <button key={s} type="button" onClick={() => timer(s)}>{describeDuration(s)}</button>)}</div>
      <form className="nt-custom" onSubmit={(e) => { e.preventDefault(); if (seconds) timer(seconds); }}>
        <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Your own: 7 min, 1:30…" aria-label="Custom time" />
        <button type="submit" disabled={!seconds}>Add</button>
      </form>
    </div>
  );
  const pick = (go: () => void) => () => { p.close(); go(); };
  const items = <>
    <BarItem icon={<ImagePlus size={I} />} testId="toolbar-image" onSelect={pick(p.onPicture)}>Picture</BarItem>
    <BarItem icon={<Link2 size={I} />} testId="toolbar-link" onSelect={pick(() => (source ? p.wrap("[", "](https://example.com)", "Link title") : p.onLink()))}>{p.inLink ? "Edit link" : "Link"}</BarItem>
    <BarItem icon={<TableIcon size={I} />} testId="toolbar-table" onSelect={pick(p.act((c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }), "\n| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n|  |  |  |\n"))}>Table</BarItem>
    <BarItem icon={<Info size={I} />} testId="toolbar-callout" onSelect={pick(p.act((c) => c.insertCallout("note"), "\n> [!NOTE]\n> ", "\n", "Callout text"))}>Callout</BarItem>
    <BarItem icon={<Minus size={I} />} testId="toolbar-divider" onSelect={pick(p.act((c) => c.setHorizontalRule(), "\n---\n"))}>Divider</BarItem>
    <BarRule />
    <BarItem icon={<CalendarClock size={I} />} hint={<ChevronRight size={14} />} testId="note-date-btn" onSelect={() => setStep("date")}>Date and time</BarItem>
    <BarItem icon={<AlarmClock size={I} />} hint={<ChevronRight size={14} />} testId="note-timer-btn" onSelect={() => setStep("timer")}>Timer</BarItem>
    <BarItem icon={<LayoutTemplate size={I} />} testId="note-templates-btn" onSelect={p.onTemplates}>Template</BarItem>
  </>;
  return returned ? <div className="bar-step" data-back key="main">{items}</div> : items;
}
