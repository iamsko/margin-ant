// Temporary browser preview of the space connections view. Not part of the app; delete before committing.
const titles = ["Cottage plan", "Kitchen", "Living room", "Budget", "Tiler", "Paint colours", "Garden", "Reading list", "Chairs", "Lamps", "Floor", "Ideas", "Bathroom", "Windows"];
const pairs = [[0,1],[0,2],[0,3],[1,4],[1,5],[2,8],[2,9],[2,5],[3,4],[0,6],[6,11],[8,9],[10,1],[10,2],[12,4],[12,0]];
(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
  invoke: async () => ({
    notes: [...titles.map((title, i) => ({ id: "n" + i, title, folder_name: "General", updated_at: "2026-11-01", kind: "note" })), { id: "g1", title: "Moodboard", folder_name: "General", updated_at: "2026-11-01", kind: "graph" }],
    links: [...pairs.map(([a, b]) => ({ source: "n" + a, target: "n" + b })), { source: "n0", target: "g1" }, { source: "n5", target: "g1" }],
  }),
};
const { createRoot } = await import("react-dom/client");
await import("../src/styles/app.css");
const { SpaceConnections } = await import("../src/components/SpaceConnections");
createRoot(document.getElementById("root")!).render(
  <SpaceConnections spaceId="s" spaceName="Cottage renovation" currentNoteId="n1" onOpenNote={(id) => console.log("open", id)} onOpenGraph={(id) => console.log("graph", id)} onClose={() => console.log("close")}/>
);
