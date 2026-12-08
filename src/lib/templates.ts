// Templates: starting text you can drop into a note. Kept in the data folder, so they are never lost.
import { readStore, serial, writeStore } from "./store";

export type Template = { id: string; name: string; md: string };

const NAME = "templates";
const queue = serial();

export const STARTER_TEMPLATES: Template[] = [
  {
    id: "starter-procedure", name: "Procedure",
    md: "## Procedure\n\n**Tools:** \n**Time:** \n\n- [ ] First step {tool: } {torque: }\n- [ ] Next step\n- [ ] Wait {timer 5 min}\n- [ ] Check it\n",
  },
  {
    id: "starter-repair", name: "Repair log",
    md: "## Repair log\n\n**Car:** \n**Date:** \n**Problem:** \n\n### What I found\n\n\n### What I did\n\n- [ ] \n\n### Parts and cost\n\n| Part | Cost |\n| --- | --- |\n|  |  |\n",
  },
  {
    id: "starter-study", name: "Study note",
    md: "## Topic\n\n### Main idea\n\n\n### Key points\n\n- \n\n### In my own words\n\n\n### Questions to test myself\n\n- \n",
  },
  {
    id: "starter-daily", name: "Daily note",
    md: "## Today\n\n### Plan\n\n- [ ] \n\n### Notes\n\n\n### Done\n\n",
  },
  {
    id: "starter-meeting", name: "Meeting",
    md: "## Meeting\n\n**With:** \n**About:** \n\n### Notes\n\n\n### Decisions\n\n\n### To do\n\n- [ ] \n",
  },
];

let cache: Template[] = STARTER_TEMPLATES.map(t => ({ ...t }));

export const getTemplates = () => cache;

const clean = (raw: unknown): Template[] | null => {
  if (!Array.isArray(raw)) return null;
  const out = raw.filter((t): t is Template => !!t && typeof t.id === "string" && typeof t.name === "string" && typeof t.md === "string");
  return out;
};

export async function primeTemplates(): Promise<void> {
  try {
    const text = await readStore(NAME);
    if (!text) return;
    const list = clean(JSON.parse(text));
    if (list) cache = list;
  } catch { /* keep the starters */ }
}

export function saveTemplates(next: Template[]): void {
  cache = next;
  void queue(() => writeStore(NAME, JSON.stringify(next))).catch(() => undefined);
}

export const newTemplateId = () => `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
