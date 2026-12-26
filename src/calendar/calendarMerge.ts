import type { CalendarDocument } from "./calendarModel";

// Compare JSON values as well as references. A fresh read from the vault
// creates new arrays and objects, even for unchanged parts of the document.
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

// Apply only local additions, edits and deletions. A simultaneous edit of
// the same record is resolved by the last writer holding the calendar lock.
function mergeRecords<T extends { id: string }>(base: T[], local: T[], latest: T[]): T[] {
  if (same(base, latest)) return local;
  if (same(base, local)) return latest;
  const before = new Map(base.map(row => [row.id, row]));
  const result = new Map(latest.map(row => [row.id, row]));
  for (const row of local) {
    if (!same(before.get(row.id), row)) result.set(row.id, row);
    before.delete(row.id);
  }
  for (const id of before.keys()) result.delete(id);
  return Array.from(result.values());
}

export function mergeCalendar(base: CalendarDocument, local: CalendarDocument, latest: CalendarDocument): CalendarDocument {
  const prefs = { ...latest.prefs };
  for (const key of Object.keys(local.prefs) as (keyof typeof prefs)[]) {
    if (!same(local.prefs[key], base.prefs[key])) Object.assign(prefs, { [key]: local.prefs[key] });
  }

  const lists = mergeRecords(base.calendars, local.calendars, latest.calendars);
  const calendars = lists.length ? lists : local.calendars;
  const ids = new Set(calendars.map(c => c.id));
  // A calendar may have been removed while another window was adding to it.
  const events = mergeRecords(base.events, local.events, latest.events).map(event =>
    ids.has(event.calendarId) ? event : { ...event, calendarId: calendars[0].id });

  const boards = mergeRecords(base.agenda.boards, local.agenda.boards, latest.agenda.boards);
  const selected = base.agenda.activeId === local.agenda.activeId ? latest.agenda.activeId : local.agenda.activeId;
  const agenda = boards.length
    ? { boards, activeId: boards.some(b => b.id === selected) ? selected : boards[0].id }
    : local.agenda;

  // Switching routines moves the previous one onto the shelf. Keep those
  // two fields together so the active routine is never also on the shelf.
  const routines = same(base.routine, local.routine) && same(base.routineShelf, local.routineShelf) ? latest : local;
  return { version: 1, calendars, events, prefs, agenda, routine: routines.routine, routineShelf: routines.routineShelf };
}
