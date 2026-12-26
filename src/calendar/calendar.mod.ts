import { createElement } from "react";
import { CalendarDays } from "lucide-react";
import { defineMod } from "../mods/defineMod.ts";

export default defineMod({
  id: "calendar", name: "Calendar", wordmark: ["Calen", "dar"], icon: CalendarDays, order: 10, defaultOn: true,
  about: "Plan days, weeks and months, with repeats, reminders and quick add.",
  keywords: "calendar schedule events reminders routine",
  load: () => import("./CalendarRoom").then(m => () => createElement(m.CalendarRoom)),
});
