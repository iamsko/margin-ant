// Temporary browser preview of the Calendar room. Not part of the app; delete before committing.
import { addDays, todayKey, type CalEvent } from "../src/calendar/calendarModel";
const t = todayKey();
let n = 0;
const ev = (title: string, day: number, cal: string, o: Partial<CalEvent> = {}): CalEvent => ({
  id: "p" + n++, title, date: addDays(t, day), endDate: addDays(t, day + (o.endDate ? Number(o.endDate) : 0)), allDay: o.start === undefined,
  start: o.start ?? null, end: o.end ?? (o.start !== undefined ? o.start + 60 : null), calendarId: cal, notes: "", location: o.location ?? "",
  repeat: o.repeat ?? "none", repeatUntil: null, remind: null, done: o.done ?? false, doneDates: [], skipDates: [], createdAt: "", updatedAt: "",
});
if (!localStorage.getItem("marginant.calendar.v1")) localStorage.setItem("marginant.calendar.v1", JSON.stringify({
  version: 1,
  calendars: [{ id: "personal", name: "Personal", color: "amber" }, { id: "work", name: "Work", color: "sky" }, { id: "habits", name: "Habits", color: "violet" }],
  prefs: { weekStart: 1, hour24: false, weekNumbers: false, showDone: true, density: "grid" },
  events: [
    ev("Morning pages & coffee", -20, "personal", { repeat: "weekdays" }),
    ev("Read twenty pages", -20, "habits", { repeat: "daily" }),
    ev("Client catch-up · Autumn Studio", -1, "work", { start: 570, end: 615, location: "Studio" }),
    ev("Design the hero layout", 0, "work", { start: 600, end: 720 }),
    ev("Review the moodboard", 0, "work", { start: 660, end: 690 }),
    ev("Lunch with Mia", 1, "personal", { start: 780, location: "Café Lune" }),
    ev("Weekend in Lisbon", 4, "personal", { endDate: "2" as unknown as string }),
    ev("Publish the case study", 2, "work", { start: 900, end: 960 }),
    ev("Plan three easy dinners", -3, "personal", { done: true }),
    ev("Pack a light weekend bag", 3, "personal"),
    ev("Gym", -6, "habits", { start: 420, end: 480, repeat: "weekly" }),
    ev("Donate the winter extras", 6, "personal"),
    ev("Quarterly review", 9, "work", { start: 840, end: 960 }),
  ],
}));
const { createRoot } = await import("react-dom/client");
await import("../src/styles/app.css");
await import("../src/styles/library-room-switch.css");
const { CalendarRoom } = await import("../src/calendar/CalendarRoom");
createRoot(document.getElementById("root")!).render(
  <CalendarRoom rooms={["spaces", "calendar", "diary"]} onNavigate={r => console.log("go", r)} />
);
