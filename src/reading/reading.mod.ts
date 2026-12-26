import { createElement } from "react";
import { BookOpen } from "lucide-react";
import { defineMod } from "../mods/defineMod.ts";

export default defineMod({
  id: "reading", name: "Reading Room", wordmark: ["Reading ", "Room"], icon: BookOpen, order: 30, defaultOn: false,
  about: "Read your books and keep bookmarks and highlights.",
  keywords: "reading room shelf books library ebook epub",
  // In the main window the shelf is part of the Spaces library page; on its own it gets the same frame.
  inLibrary: true,
  load: () => import("./ReadingRoom").then(m => () =>
    createElement("main", { className: "spaces-library item-window-shelf" }, createElement(m.ReadingRoom))),
});
