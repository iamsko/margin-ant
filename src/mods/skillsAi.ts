// Lets the helper add a skill tree to the Skill Tree room.
import { loadMod, makeId, storeMod } from "./modStore";
import { readSkills, skillFromAi } from "./skillsModel";

/** Adds the skill to the room's saved document and makes it the one the room opens on. Returns its id. */
export async function addSkillTree(name: string, nodes: { id: string; label: string; needs?: string[] }[]): Promise<string> {
  const doc = await loadMod("skills", readSkills);
  const skill = skillFromAi(name, nodes, makeId);
  await storeMod("skills", { ...doc, skills: [...doc.skills, skill] });
  try { localStorage.setItem("marginant.skills.picked", skill.id); } catch { /* not remembered */ }
  return skill.id;
}
