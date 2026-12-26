import { createElement } from "react";
import { FileScan } from "lucide-react";
import { defineMod } from "../mods/defineMod.ts";

export default defineMod({
  id: "pdf", name: "PDF", wordmark: ["PDF", ""], icon: FileScan, order: 40, defaultOn: true,
  about: "Open PDF files, read pages and add annotations.",
  keywords: "pdf document reader viewer annotation highlight",
  load: () => import("./DocumentRoom").then(m => () => createElement(m.DocumentRoom, { kind: "pdf" })),
});
