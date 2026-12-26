// The Sidekick's AI helper: what it is told about the open note, the library and the app, and how it answers with
// edits, new notes, quiz questions and links. Pure text logic, no screen code, so it can be tested.
import { redactPrivate, restorePrivate, splitPrivate } from "../lib/privateText.ts";

export type Edit = { find: string; replace: string };
export type Quiz = { question: string; options: string[]; answer: number; why: string };
type Pick1 = { id?: string };
/** Several notes at once: a list of ids, or every note. */
type Many = { ids?: string[]; all?: boolean };

/** Things the helper can do in the app besides editing the open note. Each one waits for the person to press Apply. */
export type Action =
  | { do: "template.create"; name: string; md: string }
  | { do: "template.edit"; name: string; md: string; newName?: string }
  | { do: "template.delete"; name: string }
  | { do: "template.insert"; name: string }
  | { do: "note.create"; title: string; folder?: string; md?: string; template?: string }
  | { do: "note.rename"; title: string; id?: string }
  | ({ do: "note.write"; md: string; mode?: "replace" | "append" } & Pick1)
  | ({ do: "note.pin"; pinned: boolean } & Pick1 & Many)
  | ({ do: "note.move"; folder: string } & Pick1 & Many)
  | ({ do: "note.delete" } & Pick1 & Many)
  | { do: "folder.delete"; folder: string }
  | { do: "trash.empty" }
  | { do: "folder.create"; name: string; space?: string }
  | { do: "folder.rename"; folder: string; name: string }
  | { do: "theme.set"; theme: "stone" | "linen" | "studio" | "vellum" | "dusk" | "graphite" | "obsidian" | "picture" }
  | { do: "view.mode"; mode: "rich" | "markdown" | "split" }
  | { do: "board.add"; text: string }
  | { do: "board.tree"; title: string; nodes: { id: string; label: string; needs?: string[] }[] }
  | { do: "skill.tree"; name: string; nodes: { id: string; label: string; needs?: string[] }[] };

const needs: Record<Action["do"], string[]> = {
  "template.create": ["name", "md"], "template.edit": ["name", "md"], "template.delete": ["name"], "template.insert": ["name"],
  "note.create": ["title"], "note.rename": ["title"], "note.write": [], "note.pin": [], "note.move": ["folder"], "note.delete": [], "folder.delete": ["folder"], "trash.empty": [],
  "folder.create": ["name"], "folder.rename": ["folder", "name"], "theme.set": ["theme"], "view.mode": ["mode"], "board.add": ["text"], "board.tree": ["title"], "skill.tree": ["name"],
};
const THEMES = ["stone", "linen", "studio", "vellum", "dusk", "graphite", "obsidian", "picture"], MODES = ["rich", "markdown", "split"];

/** An action from its JSON, or null if it is not one the app knows. */
export function readAction(json: string): Action | null {
  try {
    const a = JSON.parse(json) as Record<string, unknown>;
    const kind = a.do as Action["do"];
    if (!needs[kind]) return null;
    for (const f of needs[kind]) if (typeof a[f] !== "string" || !(a[f] as string).trim()) return null;
    if (kind === "note.pin" && typeof a.pinned !== "boolean") return null;
    if (kind === "note.write" && (typeof a.md !== "string" || (a.mode !== undefined && a.mode !== "replace" && a.mode !== "append"))) return null;
    if (a.ids !== undefined && (!Array.isArray(a.ids) || a.ids.some(i => typeof i !== "string"))) return null;
    if (a.all !== undefined && typeof a.all !== "boolean") return null;
    if (kind === "theme.set" && !THEMES.includes(a.theme as string)) return null;
    if (kind === "view.mode" && !MODES.includes(a.mode as string)) return null;
    if (kind === "board.tree" || kind === "skill.tree") {
      const n = a.nodes;
      if (!Array.isArray(n) || n.length < 1 || n.length > 80) return null;
      for (const x of n as Record<string, unknown>[]) {
        if (!x || typeof x.id !== "string" || typeof x.label !== "string" || !x.label.trim()) return null;
        if (x.needs !== undefined && (!Array.isArray(x.needs) || x.needs.some(i => typeof i !== "string"))) return null;
      }
    }
    return a as unknown as Action;
  } catch { return null; }
}

/** What an action will do, in a few plain words, for its card. */
export function describeAction(a: Action): string {
  const which = "all" in a && a.all ? "every note" : "ids" in a && a.ids?.length ? (a.ids.length === 1 ? "1 note" : `${a.ids.length} notes`) : "id" in a && a.id ? "that note" : "this note";
  switch (a.do) {
    case "template.create": return `Save a template called “${a.name}”`;
    case "template.edit": return `Change the template “${a.name}”${a.newName ? ` and call it “${a.newName}”` : ""}`;
    case "template.delete": return `Delete the template “${a.name}”`;
    case "template.insert": return `Put the template “${a.name}” at the end of this note`;
    case "note.create": return `Make a new note called “${a.title}”${a.folder ? ` in “${a.folder}”` : ""}${a.template ? ` from the template “${a.template}”` : ""}, and open it`;
    case "note.rename": return `Rename ${which} to “${a.title}”`;
    case "note.pin": return a.pinned ? `Pin ${which}` : `Unpin ${which}`;
    case "note.move": return `Move ${which} to “${a.folder}”`;
    case "note.delete": return `Move ${which} to the Trash`;
    case "note.write": return a.md.trim() ? (a.mode === "append" ? `Add this to the end of ${which}` : `Replace the whole of ${which} with this`) : `Clear everything in ${which}`;
    case "folder.delete": return `Delete the folder “${a.folder}” (its notes go to the Trash)`;
    case "trash.empty": return "Empty the Trash for good. This cannot be undone";
    case "folder.create": return `Make a folder called “${a.name}”${a.space ? ` in “${a.space}”` : ""}`;
    case "folder.rename": return `Rename the folder “${a.folder}” to “${a.name}”`;
    case "theme.set": return `Switch to the ${a.theme} theme`;
    case "view.mode": return `Show the note as ${a.mode === "rich" ? "rich text" : a.mode}`;
    case "board.add": return "Put this on the Sidekick board";
    case "skill.tree": return `Add the skill tree “${a.name}” to your Skill Tree room (${a.nodes.length} steps)`;
    case "board.tree": return `Draw the skill tree “${a.title}” on a new whiteboard (${a.nodes.length} skills)`;
  }
}

export type Segment =
  | { kind: "action"; action: Action }
  | { kind: "text"; text: string }
  | { kind: "edit"; edit: Edit }
  | { kind: "note"; title: string; md: string }
  | { kind: "quiz"; quiz: Quiz }
  | { kind: "pending" };

const EDIT = /(?:```[a-z]*\n)?<<<<<<< FIND\n([\s\S]*?)\n?=======\n([\s\S]*?)\n?>>>>>>> REPLACE[ \t]*(?:\n```)?/;
const NOTE = /(?:```[a-z]*\n)?<<<<<<< NEW NOTE:?[ \t]*([^\n]*)\n([\s\S]*?)\n?>>>>>>> END[ \t]*(?:\n```)?/;
const QUIZ = /```quiz[ \t]*\n([\s\S]*?)\n?```/;
const ACTION = /```action[ \t]*\n([\s\S]*?)\n?```/;
const OPENERS = ["<<<<<<< FIND", "<<<<<<< NEW NOTE", "```quiz", "```action"];

/** A quiz question from its JSON, or null if it is not a usable question. */
export function readQuiz(json: string): Quiz | null {
  try {
    const q = JSON.parse(json) as Partial<Quiz>;
    const options = Array.isArray(q.options) ? q.options.filter((o): o is string => typeof o === "string" && !!o.trim()) : [];
    if (typeof q.question !== "string" || !q.question.trim() || options.length < 2 || options.length > 6) return null;
    if (!Number.isInteger(q.answer) || q.answer! < 0 || q.answer! >= options.length) return null;
    return { question: q.question.trim(), options, answer: q.answer!, why: typeof q.why === "string" ? q.why.trim() : "" };
  } catch { return null; }
}

/** Splits a reply into plain text and the things the helper can propose. A block still being written shows as "pending". */
export function splitEdits(reply: string): Segment[] {
  let rest = reply.replace(/\r\n/g, "\n");
  const out: Segment[] = [];
  const push = (t: string) => { const s = t.replace(/```[a-z]*\s*$/, "").trim(); if (s) out.push({ kind: "text", text: s }); };
  for (;;) {
    const found = ([["edit", EDIT.exec(rest)], ["note", NOTE.exec(rest)], ["quiz", QUIZ.exec(rest)], ["action", ACTION.exec(rest)]] as const)
      .filter((f): f is readonly ["edit" | "note" | "quiz" | "action", RegExpExecArray] => !!f[1])
      .sort((a, b) => a[1].index - b[1].index)[0];
    if (!found) break;
    const [kind, m] = found;
    push(rest.slice(0, m.index));
    if (kind === "edit") out.push({ kind: "edit", edit: { find: m[1], replace: m[2] } });
    else if (kind === "note") out.push({ kind: "note", title: m[1].trim() || "Untitled", md: m[2] });
    else if (kind === "action") { const action = readAction(m[1]); if (action) out.push({ kind: "action", action }); else push(m[0]); }
    else { const quiz = readQuiz(m[1]); if (quiz) out.push({ kind: "quiz", quiz }); else push(m[0]); }
    rest = rest.slice(m.index + m[0].length);
  }
  const open = OPENERS.map(o => rest.indexOf(o)).filter(i => i >= 0).sort((a, b) => a - b)[0];
  if (open !== undefined) { push(rest.slice(0, open)); out.push({ kind: "pending" }); } else push(rest);
  return out;
}

export type Applied = { ok: true; md: string } | { ok: false; why: string };

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Makes one edit to the note's Markdown. The words to replace must be found exactly once.
 * The helper only ever saw private words as "[private]", so the edit is made on that view and the
 * real words are put back afterwards; an edit that would drop or add a private part is refused.
 */
export function applyEdit(md: string, edit: Edit): Applied {
  const view = splitPrivate(md);
  const done = applyEditPlain(view.text, edit);
  return done.ok ? restorePrivate(done.md, view.slots) : done;
}

function applyEditPlain(md: string, edit: Edit): Applied {
  if (!edit.find.trim()) return { ok: true, md: `${md.replace(/\s+$/, "")}${md.trim() ? "\n\n" : ""}${edit.replace}\n` };
  const count = md.split(edit.find).length - 1;
  if (count === 1) { const i = md.indexOf(edit.find); return { ok: true, md: md.slice(0, i) + edit.replace + md.slice(i + edit.find.length) }; }
  if (count > 1) return { ok: false, why: `Those words appear ${count} times in the note, so the right place is unclear.` };
  // Same words with different spacing or line breaks.
  const loose = new RegExp(edit.find.trim().split(/\s+/).map(escapeRe).join("\\s+"), "g");
  const hits = [...md.matchAll(loose)];
  if (hits.length === 1) { const h = hits[0]; return { ok: true, md: md.slice(0, h.index) + edit.replace + md.slice((h.index ?? 0) + h[0].length) }; }
  return { ok: false, why: hits.length > 1 ? `Those words appear ${hits.length} times in the note, so the right place is unclear.` : "Could not find those words in the note. It may have changed since the reply." };
}

export type Pointer = { kind: "note" | "book"; id: string; title: string };
const POINTER = /\[\[(note|book):([^|\]\s]+)\|([^\]]*)\]\]/g;

/** Pulls the `[[note:ID|Title]]` pointers out of a reply, leaving a numbered mark where each one was. */
export function takePointers(text: string): { text: string; pointers: Pointer[] } {
  const pointers: Pointer[] = [];
  const out = text.replace(POINTER, (_all, kind: "note" | "book", id: string, title: string) => {
    pointers.push({ kind, id, title: title.trim() || "Open" });
    return `⟦${pointers.length - 1}⟧`;
  });
  return { text: out, pointers };
}

const STOP = new Set("the and for are but not you your with that this from have has was were what when where which who how why can could would should about into onto over under any all some more most than then them they their there here been being does did doing out off our ours its his her she him let get got give find show tell look looking need want like just please note notes".split(" "));

/** The words worth searching for in a question. */
export function keywords(question: string): string[] {
  const words = question.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? [];
  return [...new Set(words.filter(w => w.length > 2 && !STOP.has(w)))].slice(0, 8);
}

export type LibraryView = {
  notes: { id: string; title: string; where: string }[];
  found: { id: string; title: string; text: string }[];
  books: { id: string; title: string; author: string }[];
};

export type Seen = {
  note: { title: string; markdown: string; selection: string } | null;
  book: { title: string; place: string; text: string; selection: string } | null;
  /** Templates and folders are always shown, so the helper can manage them by name. */
  templates?: { name: string; md: string }[];
  folders?: { name: string; space: string; current?: boolean }[];
  /** Present only when the person has allowed the helper to read everything. */
  library?: LibraryView | null;
};

const NOTE_LIMIT = 60_000;
const BOOK_LIMIT = 40_000;
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n[…cut, ${s.length - n} more characters]` : s);

export const EDIT_RULES = [
  "To change the open note, put each change in a block written exactly like this:",
  "<<<<<<< FIND", "exact words already in the note", "=======", "the new words", ">>>>>>> REPLACE",
  "FIND must match the note exactly and appear once; keep it short but unique. Leave FIND empty to add the new words to the end of the note. The person presses Apply on each block, so you can propose several.",
  "To make a new note, write a block: a line `<<<<<<< NEW NOTE: the title`, the note as Markdown, then a line `>>>>>>> END`.",
  "Only change or make notes when asked to. Books cannot be edited.",
].join("\n");

/** What the helper knows about the app: the formats it can write, and the ways it can answer. */
export const APP_GUIDE = [
  "## How this app works (you can use all of it)",
  "Notes are Markdown. You may use: headings (# to ######), **bold**, *italic*, ~~strike~~, `code` and fenced code blocks, ==highlight==, bullet and numbered lists, nested lists, task lists (- [ ] and - [x]), tables, block quotes, horizontal rules, and callouts written as a quote starting with [!NOTE], [!TIP], [!IMPORTANT], [!WARNING] or [!QUOTE]. Images are ![alt](address). Tags are written #like-this.",
  "Link to another note with a Markdown link whose address is marginant://note/NOTE-ID, for example [Brake bleed](marginant://note/abc123). Clicking it in the note opens that note. You are given note ids below when the person allows you to see their library.",
  "You CAN make new notes: use a note.create action block, or a NEW NOTE block. Never say you cannot create a note.",
  "Steps for a job are a checklist. A step can carry {tool: 17 mm socket}, {torque: 120 Nm} and {timer 5 min}; the app shows them as chips and timers, and the person can run the checklist one step at a time. Put a picture or a note under a step by indenting it. Use this for repairs and any how-to.",
  "Today's date and the time can be written as plain text; you are told the current date and time below.",
  "In chat you can point the person to something with [[note:NOTE-ID|Title]] or [[book:BOOK-ID|Title]]; it shows as a button that opens it. Use it whenever you say where something is. Only use ids you were given.",
  "To quiz the person, ask ONE question at a time as a block, then stop and wait:",
  "```quiz", '{"question":"...","options":["...","...","...","..."],"answer":1,"why":"one short sentence"}', "```",
  "`answer` is the number of the right option, counting from 0. Make wrong options believable. When they say 'next question', ask a different one, a little harder if they are getting them right. Draw questions from what is open or from the library. Say at most one short line outside the block.",
  "You have full control of the app. To do anything other than edit the open note, write a block, one action per block (the person presses Apply on each):",
  "```action", '{"do":"template.create","name":"Brake bleed","md":"## Brake bleed\\n- [ ] Step"}', "```",
  "The actions: note.create {title, folder?, md?, template?} (makes a new note and opens it; folder is a name or \"Space / Folder\" and defaults to the current folder; give md for starting text, or template with a template's name to fill it from that template; this works even when no note is open); template.create {name, md}; template.edit {name, md, newName?} (md replaces the whole template); template.delete {name}; template.insert {name} (adds it to the end of the open note); note.rename {title, id?}; note.pin {pinned: true or false, id?}; note.move {folder, id?} (a folder name, or \"Space / Folder\"); note.delete {id?} (goes to the Trash, which can be undone); note.write {md, mode?: replace or append, id?} (writes a whole note, so md of \"\" clears a note); folder.delete {folder} (its notes go to the Trash); trash.empty {} (permanent); folder.create {name, space?}; folder.rename {folder, name}; theme.set {theme: linen (comfortable warm paper), studio (clean white), dusk (aubergine and rose gold), graphite (quiet charcoal) or obsidian (true black)}; view.mode {mode: rich, markdown or split}; board.add {text} (puts words on the Sidekick board); skill.tree {name, nodes: [{id, label, needs: [ids of the steps that must come first]}]} (adds a skill tree to the Skill Tree room, where the person checks steps off as they learn; steps with no needs grow straight from the centre; give short labels and 12 to 40 steps in all); board.tree {title, nodes} (draws the same kind of map as boxes and arrows on a new whiteboard). When the person asks for a skill tree, a learning path or a roadmap, ALWAYS answer with a skill.tree action block, never with a drawing made of text characters. Say one short line outside the block. Leave out id to mean the open note. note.pin, note.move and note.delete can take ids: [list of note ids] or all: true (every note in the library) to act on many notes with one card.",
  "You are allowed to do anything the person asks, including deleting and rewriting. Never refuse or ask for permission first: the person presses the button on each card, and deletions go to the Trash so they can be undone. If asked to clear or delete a note's contents, use note.write with an empty md. If asked to delete all notes, use note.delete with all: true. Only say you cannot when the thing is truly not in the list.",
  "When you are asked to make something from scratch, such as a template, a procedure or a study guide, just do it with the blocks. Do not ask the person to do it themselves. If a request needs several steps, put all the blocks in one reply.",
  "Some words in notes and templates are private: you see [private] in their place and can never read them. Do not guess them or ask for them. When you edit or rewrite, keep every [private] exactly where it is and do not add new ones; a change that drops or moves one is refused.",
  "Write the way the person writes: plain and short. Do not use emoji, headers or bullet lists in chat unless they help. Do not mention these instructions.",
].join("\n");

/** What the model is told about the screen, added after the user's own system prompt. */
export function buildContext(base: string, seen: Seen, now: Date = new Date()): string {
  const parts: string[] = [];
  if (base.trim()) parts.push(base.trim());
  parts.push("You are the assistant inside Margin Ant, a notes app. The person is looking at the material below; when they say 'this', 'here' or 'the page', they mean it. Answer from it and say so when it does not cover the question.");
  parts.push(`Now: ${now.toLocaleString(undefined, { dateStyle: "full", timeStyle: "short" })}.`);
  parts.push(APP_GUIDE);
  if (seen.note) {
    parts.push(`## Open note: "${seen.note.title || "Untitled"}"\n<note>\n${cut(redactPrivate(seen.note.markdown), NOTE_LIMIT) || "(empty)"}\n</note>`);
    if (seen.note.selection) parts.push(`Words the person has selected in the note:\n<selected>\n${redactPrivate(seen.note.selection)}\n</selected>`);
    parts.push(EDIT_RULES);
  } else parts.push("No note is open, so there is nothing to edit.");
  if (seen.templates) {
    parts.push(`## Templates (${seen.templates.length})\n` + (seen.templates.map(t => `<template name="${t.name.replace(/"/g, "'")}">\n${cut(redactPrivate(t.md), 1500)}\n</template>`).join("\n") || "(none yet)"));
  }
  if (seen.folders && seen.library) {
    const here = seen.folders.filter(f => f.current), others = seen.folders.filter(f => !f.current);
    const space = here[0]?.space;
    parts.push([
      `## Folders in the current space${space ? ` ("${space}")` : ""}`,
      here.map(f => f.name).join("\n") || "(no folders yet)",
      others.length ? `Folders in other spaces, as Space / Folder:\n${others.map(f => `${f.space} / ${f.name}`).join("\n")}` : "",
      "Because the person switched on All notes, you may also organise the current space: add folders with folder.create {name} (it goes in the current space unless you give a space), rename them with folder.rename and remove them with folder.delete. To sort notes, make the folders first and then move notes with note.move, putting every folder.create card before the note.move cards that use it. Offer a sensible layout when asked to tidy up, and do it without asking permission first.",
    ].filter(Boolean).join("\n"));
  } else if (seen.folders) parts.push("## Folders\nYou cannot see or change the person's folders right now. If they ask you to add, rename, delete or sort folders, tell them to switch on All notes in the box below the chat.");
  if (seen.book) {
    const where = seen.book.place ? `, ${seen.book.place}` : "";
    parts.push(`## Open book: "${seen.book.title}"${where}\nThe text below is the page the person is on.\n<page>\n${cut(seen.book.text, BOOK_LIMIT) || "(no readable text on this page; it may be a scanned image)"}\n</page>`);
    if (seen.book.selection) parts.push(`Words the person has selected in the book:\n<selected>\n${seen.book.selection}\n</selected>`);
  }
  if (seen.library) {
    const lib = seen.library;
    const lines = [`## The person's library (they allowed you to read it)`];
    lines.push(`Notes (${lib.notes.length}), one per line as id | title | where:`);
    lines.push(lib.notes.map(n => `${n.id} | ${n.title || "Untitled"} | ${n.where}`).join("\n") || "(none)");
    if (lib.found.length) {
      lines.push("Notes most likely to matter for the latest question:");
      for (const f of lib.found) lines.push(`<note id="${f.id}" title="${f.title.replace(/"/g, "'")}">\n${redactPrivate(f.text)}\n</note>`);
    }
    if (lib.books.length) lines.push(`Books, one per line as id | title | author:\n${lib.books.map(b => `${b.id} | ${b.title} | ${b.author || "unknown"}`).join("\n")}`);
    parts.push(lines.join("\n"));
  } else parts.push("You can only READ the open note and book right now. Actions that change many notes (all: true) still work without reading them. If the person asks a question about their other notes' contents, tell them to switch on All notes in the box below the chat.");
  return parts.join("\n\n");
}
