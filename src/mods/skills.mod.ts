import { Waypoints } from "lucide-react";
import { defineMod } from "./defineMod.ts";

export default defineMod({
  id: "skills", name: "Skill Tree", wordmark: ["Skill ", "Tree"], icon: Waypoints, order: 70, defaultOn: true,
  about: "Name a skill, grow its tree your way, and light up what you know.",
  keywords: "skill tree skills progress",
  load: () => import("./SkillTreeRoom").then(m => m.SkillTreeRoom),
});
