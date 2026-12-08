// Temporary browser preview of graph groups. Not part of the app; delete before committing.
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "../src/styles/app.css";
import "../src/styles/workspace-polish.css";
import "../src/graphs/spaceGraphs.css";
import { GraphCanvas, emptyGraph, type GraphDocument, type GraphNode } from "../src/graphs/GraphCanvas";

const base = { font: "serif", size: 18, weight: 400, color: "butter" } as const;
const pic = (name: string, w: number, h: number) => ({ id: name, kind: "image" as const, title: name, src: `/paintings/full/${name}.jpg`, width: w, height: h });
const note = (id: string, title: string, text: string) => ({ id, kind: "note" as const, title, text });
const nodes: GraphNode[] = [
  { ...base, id: "t1", kind: "text", x: 40, y: 0, text: "Cottage renovation", size: 30, weight: 600 },
  { ...base, id: "s1", kind: "sticky", x: 40, y: 80, text: "Call the tiler on Monday", font: "sans" },
  { ...base, id: "g1", kind: "group", x: 320, y: 70, text: "The Cottage", items: [
    pic("great-wave", 1000, 690), pic("irises", 1000, 790), pic("wheat-field", 1000, 800),
    note("n1", "Thoughts", "Warm light in the kitchen.\nKeep the old beams.\nTerracotta floor?"),
    note("n2", "Things I need", "Living room\n- sofa\n- reading lamp\n- rug\n\nKitchen\n- open shelves\n- brass taps"),
    { id: "f1", kind: "file", title: "Floor plan.pdf", src: "/missing.pdf" },
    { id: "f2", kind: "file", title: "Budget.xlsx", src: "/missing.xlsx" },
  ] },
  { ...base, id: "g2", kind: "group", x: 40, y: 330, text: "Chairs", items: [
    pic("dance-class", 1000, 900), note("n3", "Chairs and their surroundings", "Wood, cane, wool."),
  ] },
  { ...base, id: "g3", kind: "group", x: 600, y: 420, text: "Empty group", items: [] },
];

function Preview() {
  const [doc, setDoc] = useState<GraphDocument>({ ...emptyGraph(), nodes });
  return <div style={{ position: "fixed", inset: 0, display: "flex" }}>
    <div className="gs-board-frame" style={{ flex: 1, position: "relative" }}><GraphCanvas value={doc} onChange={setDoc}/></div>
  </div>;
}
createRoot(document.getElementById("root")!).render(<StrictMode><Preview/></StrictMode>);
