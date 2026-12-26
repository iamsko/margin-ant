// Every mod in the app. To add a built-in mod: make a folder with its room and a `name.mod.ts`
// (see defineMod.ts), then add one line here. Nothing else in the app needs to change.
// Loose-file mods (mods/<id> in the project, see mods/README.md) are added by looseMods.ts.
import type { ModManifest } from "./defineMod.ts";
import calendar from "../calendar/calendar.mod.ts";
import focus from "../focus/focus.mod.ts";
import reading from "../reading/reading.mod.ts";
import pdf from "../documents/pdf.mod.ts";
import writer from "../documents/writer.mod.ts";
import agent from "../agent/agent.mod.ts";
import skills from "./skills.mod.ts";
import crm from "../crm/crm.mod.ts";
import { looseManifests } from "./looseMods.ts";

const BUILT_IN: readonly ModManifest[] = [calendar, focus, reading, pdf, writer, agent, skills, crm];
const taken = new Set(["spaces", "settings", ...BUILT_IN.map(m => m.id)]);

export const MODS: readonly ModManifest[] = [...BUILT_IN, ...looseManifests().filter(m => !taken.has(m.id))]
  .sort((a, b) => a.order - b.order);

const byId = new Map(MODS.map(m => [m.id, m]));
export const modById = (id: string): ModManifest | undefined => byId.get(id);
