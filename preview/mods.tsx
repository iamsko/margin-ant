// Temporary browser preview of the small rooms. Not part of the app; delete before committing.
import { StrictMode, useState } from "react";
const { createRoot } = await import("react-dom/client");
// Every style sheet all the app loads, so clashes show here too.
import.meta.glob("../src/**/*.css", { eager: true });
await import("../src/styles/app.css");
await import("../src/styles/library-room-switch.css");
const { SkillTreeRoom } = await import("../src/mods/SkillTreeRoom");
const { CalendarRoom } = await import("../src/calendar/CalendarRoom");
const { FocusRoom } = await import("../src/focus/FocusRoom");
const all = { skills: SkillTreeRoom, calendar: CalendarRoom, focus: FocusRoom };
function Preview() {
  const [room, setRoom] = useState<keyof typeof all>("skills");
  (window as unknown as { go: (r: keyof typeof all) => void }).go = setRoom;
  const R = all[room];
  return <R rooms={["calendar", "focus", "skills"]} onNavigate={r => setRoom(r as keyof typeof all)} />;
}
createRoot(document.getElementById("root")!).render(<StrictMode><Preview /></StrictMode>);
