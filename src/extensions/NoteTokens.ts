// Draws {timer 10 min}, {tool: ...} and {torque: ...} in a note as small chips. The words stay plain text in the note,
// so they save and export like anything else. A timer gets a button that starts and stops it.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { Node as PMNode } from "@tiptap/pm/model";
import { findTokens, formatClock } from "../lib/timerTokens";
import { resetTimer, subscribeTimers, timerState, toggleTimer } from "../lib/timerRuntime";

const key = new PluginKey("noteTokens");

function timerWidget(id: string, total: number): HTMLElement {
  const box = document.createElement("span");
  box.className = "note-timer";
  box.contentEditable = "false";
  const go = document.createElement("button");
  go.type = "button";
  const reset = document.createElement("button");
  reset.type = "button"; reset.className = "note-timer-reset"; reset.textContent = "↺"; reset.title = "Reset the timer";
  box.append(go, reset);
  const paint = () => {
    const t = timerState(id, total);
    const running = t.endsAt !== null;
    box.dataset.state = t.done ? "done" : running ? "running" : t.left < t.total ? "paused" : "idle";
    go.textContent = t.done ? "Done" : `${running ? "❚❚" : "▶"} ${formatClock(t.left)}`;
    go.title = running ? "Pause" : t.done ? "Start again" : "Start the timer";
    reset.hidden = !(t.done || t.left < t.total);
  };
  paint();
  const off = subscribeTimers(paint);
  (box as unknown as { _off: () => void })._off = off;
  go.addEventListener("mousedown", e => e.preventDefault());
  go.addEventListener("click", e => { e.preventDefault(); toggleTimer(id, total); });
  reset.addEventListener("mousedown", e => e.preventDefault());
  reset.addEventListener("click", e => { e.preventDefault(); resetTimer(id, total); });
  return box;
}

function build(doc: PMNode): DecorationSet {
  const found: Decoration[] = [];
  const seen = new Map<number, number>();
  doc.descendants((node, pos) => {
    if (!node.isTextblock || node.type.spec.code) return;
    const text = node.textContent;
    if (!text.includes("{")) return;
    // Positions inside a text block: this plain-text walk is right when the block has only text and simple marks.
    const offsets: { from: number; to: number; start: number }[] = [];
    let at = 0;
    node.forEach((child, offset) => {
      if (child.isText) { offsets.push({ from: pos + 1 + offset, to: pos + 1 + offset + child.nodeSize, start: at }); at += child.text!.length; }
      else at += 1;
    });
    const toDoc = (i: number) => { const o = offsets.find(r => i >= r.start && i <= r.start + (r.to - r.from)); return o ? o.from + (i - o.start) : null; };
    for (const t of findTokens(text)) {
      const from = toDoc(t.start), to = toDoc(t.end);
      if (from === null || to === null) continue;
      found.push(Decoration.inline(from, to, { class: `note-token note-token-${t.kind}` }));
      if (t.kind === "timer") {
        const n = (seen.get(t.seconds!) ?? 0) + 1;
        seen.set(t.seconds!, n);
        const id = `${t.seconds}:${n}`;
        found.push(Decoration.widget(to, () => timerWidget(id, t.seconds!), {
          side: 1, key: `timer-${id}`,
          destroy: (node: Node) => (node as unknown as { _off?: () => void })._off?.(),
        }));
      }
    }
  });
  return DecorationSet.create(doc, found);
}

export const NoteTokens = Extension.create({
  name: "noteTokens",
  addProseMirrorPlugins() {
    return [new Plugin({
      key,
      state: { init: (_, { doc }) => build(doc), apply: (tr, old) => (tr.docChanged ? build(tr.doc) : old) },
      props: { decorations: state => key.getState(state) },
    })];
  },
});
