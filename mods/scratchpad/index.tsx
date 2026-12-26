// A loose-file mod. While `Live editing.cmd` runs, each save here shows in the app within a second.
import { useModDocument } from "@marginant/mod";
import { Sparkles } from "lucide-react";
import type { ModRoomProps } from "@marginant/mod";

type Doc = { items: string[] };
const read = (raw: unknown): Doc => {
  const value = raw as Partial<Doc> | null;
  return { items: Array.isArray(value?.items) ? value.items.filter(i => typeof i === "string") : [] };
};

function Room(_props: ModRoomProps) {
  const { doc, update } = useModDocument("scratchpad", read);
  if (!doc) return null;
  return <div style={{ padding: 32, maxWidth: 640 }}>
    <h1 style={{ fontFamily: "var(--font-serif)", fontWeight: 500 }}>Scratchpad</h1>
    <form onSubmit={e => {
      e.preventDefault();
      const field = e.currentTarget.elements.namedItem("item") as HTMLInputElement;
      const text = field.value.trim();
      if (text) update(d => ({ items: [text, ...d.items] }));
      field.value = "";
    }}>
      <input name="item" className="input" placeholder="Add something and press Enter" autoFocus />
    </form>
    <ul>{doc.items.map((item, i) => <li key={i}>{item}</li>)}</ul>
  </div>;
}

export default {
  id: "scratchpad",
  name: "Scratchpad",
  icon: Sparkles,
  about: "A quick list for loose thoughts. Built as a loose-file mod.",
  Room,
};
