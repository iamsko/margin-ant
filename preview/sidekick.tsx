// Temporary browser preview of the note bar and Sidekick. Not part of the app; delete before committing.
const { createRoot } = await import("react-dom/client");
const React = await import("react");
await import("../src/styles/app.css");
const { NoteTabsBar } = await import("../src/components/NoteTabsBar");
const { SidekickPane } = await import("../src/sidekick/SidekickPane");
localStorage.removeItem("marginant.sidekick.n1");
const { findInNote } = await import("../src/sidekick/findInNote");
const spaces = [{ id: "s1", name: "Thesis" }, { id: "s2", name: "Bees" }] as never[];
function Demo() {
  const [tabs, setTabs] = React.useState([
    { id: "n1", title: "Chapter 3: the grey mite", space_id: "s1", folder_id: "f" },
    { id: "n2", title: "Hive inspection, July", space_id: "s2", folder_id: "f", color: "#76b3e3" },
    { id: "n3", title: "Reading list", space_id: "s1", folder_id: "f" },
  ]);
  const [open, setOpen] = React.useState(true);
  return <div style={{ display: "flex", flexDirection: "column", height: "100vh", background: "var(--bg-canvas)" }}>
    <NoteTabsBar tabs={tabs} spaces={spaces} activeSpaceId="s1" activeNoteId="n1" canGoBack canGoForward={false} sidekickOpen={open}
      onToggleSidekick={() => setOpen(v => !v)} onBack={() => {}} onForward={() => {}} onSelectTab={() => {}} onCloseTab={t => setTabs(x => x.filter(y => y.id !== t.id))}
      onColorTab={(t, color) => setTabs(x => x.map(y => y.id === t.id ? { ...y, color } : y))} />
    <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
      <div className="folio-prose" style={{ flex: 1, overflow: "auto", padding: "40px 56px", font: "17px/1.7 Georgia, serif", color: "var(--ink-primary)" }}>
        <div className="ProseMirror" contentEditable suppressContentEditableWarning>
          <h1>The Grey Mite</h1>
          <p>The grey mite is a small arthropod, less than 1 mm in length, and has a simple, unsegmented body plan. Its small size makes it easily overlooked; some species live in water, many live in soil as decomposers.</p>
          <h2>Why hives weaken</h2>
          <p>Constant removal of propolis may in turn increase <strong>physiological stress</strong>, which results in <mark style={{ background: "#fbe7a0" }}>increased immune activity</mark> and thus reduced individual fitness.</p>
          <p>Grasshoppers are plant-eaters, with a few species at times becoming serious pests of cereals, vegetables and pasture.</p>
        </div>
      </div>
      {open && <SidekickPane noteId="n1" noteTitle="Chapter 3: the grey mite" width={560} onWidth={() => {}} onClose={() => setOpen(false)}
        onFind={item => findInNote(item.text)} />}
    </div>
  </div>;
}
createRoot(document.getElementById("root")!).render(<Demo />);
