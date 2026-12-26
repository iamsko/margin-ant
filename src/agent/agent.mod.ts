import { Bot } from "lucide-react";
import { defineMod } from "../mods/defineMod.ts";

export default defineMod({
  id: "agent", name: "Agent", wordmark: ["Ag", "ent"], icon: Bot, order: 60, defaultOn: true,
  about: "Chat with Anthropic or ChatGPT models using your own API keys.",
  keywords: "agent ai assistant",
  load: () => import("./AgentRoom").then(m => m.AgentRoom),
});
