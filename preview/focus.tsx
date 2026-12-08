// Temporary browser preview of the Focus room. Not part of the app; delete before committing.
const notes = [
  { id: "a", folder_id: "f", space_id: "s", space_name: "Thesis", folder_name: "Chapters", title: "Chapter 3 outline", excerpt: "1. Method  2. Interviews with twelve studios  3. What changed after the move to remote work", is_pinned: false, tags: [], created_at: "", updated_at: "" },
  { id: "b", folder_id: "f", space_id: "s", space_name: "Life", folder_name: "Lists", title: "Today's three things", excerpt: "Finish the draft. Reply to Mia. Book the dentist.", is_pinned: false, tags: [], created_at: "", updated_at: "" },
  { id: "c", folder_id: "f", space_id: "s", space_name: "Life", folder_name: "Lists", title: "Reading list", excerpt: "Deep Work, Peak, Four Thousand Weeks", is_pinned: false, tags: [], created_at: "", updated_at: "" },
];
(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
  invoke: async (cmd: string, args: { id?: string }) => {
    if (cmd === "list_all_notes") return notes;
    if (cmd === "get_note") { const n = notes.find(x => x.id === args.id)!; return { ...n, content_text: n.excerpt + "\n\nMore text in the full note." }; }
    if (cmd === "get_calendar") return JSON.parse(localStorage.getItem("marginant.calendar.v1") ?? "null");
    return null;
  },
};
const { createRoot } = await import("react-dom/client");
await import("../src/styles/app.css");
await import("../src/styles/library-room-switch.css");
const { FocusRoom } = await import("../src/focus/FocusRoom");
createRoot(document.getElementById("root")!).render(<FocusRoom rooms={["spaces", "calendar", "focus"]} onNavigate={r => console.log("go", r)} />);
