import { useLayoutEffect, useRef, useState } from "react";
import { failureText, openReply, readStream, type Provider, type Turn } from "../agent/agentModel";
import { getAgentSettings } from "../agent/settingsStore";
import type { DocumentBridge } from "./documentBridge";
import {
  changeLabels, prepareChanges, previewReply, readReply, requestText, systemPrompt,
  type Change, type Entry, type Snapshot,
} from "./sidekickModel";

type Choice = { provider: Provider; model: string };

function recent(lines: Entry[]): Turn[] {
  const turns: Turn[] = [];
  let remaining = 24_000;
  for (const line of lines.slice(-20).reverse()) {
    if (line.error) continue;
    const edits = line.edits?.map(({ change, undone }) =>
      `${undone ? "Undone" : changeLabels[change.op]} — ${change.text || change.find || ""}`).join("\n");
    const text = [line.text, edits, line.quiz?.question].filter(Boolean).join("\n");
    if (!text) continue;
    if (text.length > remaining) break;
    remaining -= text.length;
    turns.unshift({ role: line.role, text });
  }
  while (turns.length && turns[0].role !== "user") turns.shift();
  return turns;
}

const message = (e: unknown) => e instanceof Error ? e.message : String(e);

export function useDocumentChat(bridge: DocumentBridge, id: string) {
  const history = bridge.history(id);
  const [lines, setLines] = useState(history.lines);
  const [draft, setText] = useState(history.draft);
  const [busy, setBusy] = useState<"" | "reading" | "asking" | "editing">("");
  const pending = useRef<AbortController | null>(null);
  const [problem, setProblem] = useState("");
  useLayoutEffect(() => () => { pending.current?.abort(); }, []);

  const setDraft = (text: string) => { history.draft = text; setText(text); };
  const update = (next: Entry[]) => { history.lines = next; setLines(next); };
  const patch = (i: number, change: Partial<Entry>) => {
    update(history.lines.map((line, n) => n === i ? { ...line, ...change } : line));
  };
  function clear() {
    if (pending.current) return;
    history.undo = undefined;
    setProblem("");
    update([]);
    setDraft("");
  }
  async function commit(source: Snapshot, requested: Change[], index: number, signal: AbortSignal) {
    const changes = prepareChanges(bridge.kind, source, requested);
    if (!changes.length) return;
    setBusy("editing");
    const done: NonNullable<Entry["edits"]> = [];
    let token = source.token;
    for (const change of changes) {
      signal.throwIfAborted();
      // Verification and mutation are one synchronous operation inside the
      // editor. Never obtain a fresh revision to retry a rejected edit.
      token = await bridge.apply(id, token, change);
      done.push({ change });
      history.undo = { token, count: done.length };
      patch(index, { edits: [...done] });
    }
  }
  async function run(text: string, model: Choice | undefined, direct?: Change) {
    if (pending.current || !text.trim() || (!model && !direct)) return;
    const ctl = new AbortController();
    const { signal } = ctl;
    const settings = getAgentSettings();
    pending.current = ctl;
    const before = history.lines.slice(-98);
    const turns: Entry[] = direct ? before : [...before, { role: "user", text }];
    const index = turns.length;
    update([...turns, { role: "assistant", text: "" }]);
    if (!direct) setDraft("");
    setBusy("reading"); setProblem("");
    let streaming = false;
    try {
      // Direct PDF actions only need the displayed page, even in a long book.
      const source = await bridge.read(id, direct?.page);
      signal.throwIfAborted();
      if (direct) {
        await commit(source, [direct], index, signal);
        setDraft("");
        return;
      }
      if (!model) return;
      if (!settings.keys[model.provider] || getAgentSettings() !== settings) {
        throw new Error("AI settings changed while reading the file. Review the selected model and send again.");
      }
      if (source.truncated || source.text.length > 100_000 || (source.selection?.length ?? 0) > 20_000) {
        patch(index, { partial: true });
      }
      const provider = settings.settings[model.provider];
      const system = systemPrompt(bridge.kind, provider.system);
      const messages: Turn[] = [...recent(before), { role: "user", text: requestText(source, text) }];
      setBusy("asking"); streaming = true;
      const reply = await openReply(model.provider, model.model, settings.keys[model.provider],
        { ...provider, system }, messages, signal);
      let raw = "", thinking = "", visible = "";
      await readStream(model.provider, reply.body!, piece => {
        if (signal.aborted) return;
        if (piece.kind === "thinking") { thinking += piece.text; patch(index, { thinking }); }
        else {
          raw += piece.text;
          const next = previewReply(raw);
          if (next !== visible) { visible = next; patch(index, { text: visible }); }
        }
      }, true);
      streaming = false;
      signal.throwIfAborted();
      const parsed = readReply(bridge.kind, raw);
      patch(index, { text: parsed.prose, quiz: parsed.quiz });
      await commit(source, parsed.changes, index, signal);
    } catch (e) {
      const error = signal.aborted ? "Stopped." : streaming && model ? failureText(model.provider, e) : message(e);
      patch(index, { error });
    } finally {
      pending.current = null;
      setBusy("");
    }
  }

  // Only undo the last group of Sidekick edits, and only while its exact
  // revision is current. Native Ctrl+Z remains available inside either editor.
  async function undo() {
    const group = history.undo;
    if (!group || pending.current) return;
    let index = history.lines.length - 1;
    while (index >= 0 && !history.lines[index].edits?.some(e => !e.undone)) index--;
    if (index < 0) return;
    const ctl = new AbortController();
    pending.current = ctl;
    setBusy("editing"); setProblem("");
    try {
      while (group.count > 0) {
        ctl.signal.throwIfAborted();
        group.token = await bridge.apply(id, group.token, { op: "undo" });
        group.count--;
        patch(index, { edits: history.lines[index].edits?.map((edit, i) => i === group.count ? { ...edit, undone: true } : edit) });
      }
      history.undo = undefined;
    } catch (e) {
      setProblem(message(e));
    } finally {
      pending.current = null;
      setBusy("");
    }
  }

  return { lines, draft, setDraft, run, undo, canUndo: !!history.undo, problem, busy,
    stop: () => pending.current?.abort(), clear, answer: (index: number, answer: number) => patch(index, { answer }) };
}
