// A procedure is an ordinary checklist in a note. Each step can name its tools and torque, carry a timer, a picture and notes:
//
//   - [ ] Remove the wheel {tool: 19 mm socket} {torque: 120 Nm}
//       ![](picture)
//       Keep the nuts in the order they came off.
//   - [ ] Let the fluid settle {timer 5 min}
//
// This reads that text back as steps, and ticks a step by changing its box in the Markdown.
import { findTokens, stripTokens } from "./timerTokens.ts";

export type Step = {
  /** Line of the checkbox in the Markdown, counting from 0. */
  line: number;
  checked: boolean;
  text: string;
  tools: string[];
  torque: string[];
  timers: { label: string; seconds: number }[];
  images: { src: string; alt: string }[];
  notes: string[];
};

const TASK = /^(\s*)[-*+]\s+\[([ xX])\]\s?(.*)$/;
const IMAGE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

export function parseSteps(md: string): Step[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const steps: Step[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = TASK.exec(lines[i]);
    if (!m) continue;
    const indent = m[1].length;
    const step: Step = { line: i, checked: m[2] !== " ", text: "", tools: [], torque: [], timers: [], images: [], notes: [] };
    const body = [m[3]];
    // Lines that belong to this step: indented under it, or plain lines until the next list item or heading.
    for (let j = i + 1; j < lines.length; j++) {
      const next = lines[j];
      if (!next.trim()) { if (/^\s+\S/.test(lines[j + 1] ?? "")) continue; break; }
      if (/^\s*#{1,6}\s/.test(next) || TASK.test(next) || /^\s*[-*+]\s/.test(next) && next.search(/\S/) <= indent) break;
      if (next.search(/\S/) <= indent && !/^\s*!\[/.test(next)) break;
      body.push(next.trim());
    }
    for (const [k, part] of body.entries()) {
      for (const t of findTokens(part)) {
        if (t.kind === "tool") step.tools.push(t.value);
        else if (t.kind === "torque") step.torque.push(t.value);
        else step.timers.push({ label: t.value, seconds: t.seconds! });
      }
      for (const img of part.matchAll(IMAGE)) step.images.push({ alt: img[1], src: img[2] });
      const plain = stripTokens(part.replace(IMAGE, "")).trim();
      if (!plain) continue;
      if (k === 0) step.text = plain; else step.notes.push(plain.replace(/^[-*+]\s+/, ""));
    }
    steps.push(step);
  }
  return steps;
}

/** The Markdown with one step's box ticked or cleared. */
export function setStepChecked(md: string, line: number, checked: boolean): string {
  const lines = md.split("\n");
  const row = lines[line];
  if (row === undefined || !TASK.test(row.replace(/\r$/, ""))) return md;
  lines[line] = row.replace(/\[([ xX])\]/, checked ? "[x]" : "[ ]");
  return lines.join("\n");
}
