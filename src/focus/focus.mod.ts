import { Timer } from "lucide-react";
import { defineMod } from "../mods/defineMod.ts";

export default defineMod({
  id: "focus", name: "Focus", wordmark: ["Fo", "cus"], icon: Timer, order: 20, defaultOn: true,
  about: "A calm full-screen timer with proven work rhythms, today’s plan and pinned notes.",
  keywords: "focus timer pomodoro session",
  load: () => import("./FocusRoom").then(m => m.FocusRoom),
});
