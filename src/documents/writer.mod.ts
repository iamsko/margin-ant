import { createElement } from "react";
import { FilePenLine } from "lucide-react";
import { defineMod } from "../mods/defineMod.ts";

export default defineMod({
  id: "writer", name: "Writer", wordmark: ["Wri", "ter"], icon: FilePenLine, order: 50, defaultOn: true,
  about: "Write, edit and format documents.",
  keywords: "writer word processor document editor text format",
  load: () => import("./DocumentRoom").then(m => () => createElement(m.DocumentRoom, { kind: "writer" })),
});
