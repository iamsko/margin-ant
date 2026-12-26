import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
// Fonts ship with the app, so the typography is the same offline.
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/newsreader/latin-400.css";
import "@fontsource/newsreader/latin-400-italic.css";
import "@fontsource/newsreader/latin-500.css";
import "@fontsource/newsreader/latin-600.css";
import "./styles/themes.css";
import "./styles/app.css";
import App from "./App";
import "./styles/workspace-polish.css";
import "./styles/highlight.css";
// timeless.css restyles these rooms. Their own stylesheets load here, before it, so a room opened
// later (rooms are loaded on demand) can never put its old colours back on top.
import "./calendar/calendar.css";
import "./agent/agent.css";
import "./focus/focus.css";
import "./reading/shelf.css";
import "./styles/settings.css";
import "./styles/theme-picker.css";
import "./styles/timeless.css";
import "./styles/folder.css";
// One control system for every room. Loaded last so it settles every older room style.
import "./styles/system.css";
import { applyTextStrength } from "./lib/textStrength";
applyTextStrength();
import "./lib/textLookStore";
import { Backdrop } from "./components/Backdrop";
import { bridgeClipboardPictures } from "./lib/clipboardPictures";
import { StickyWindow } from "./focus/StickyWindow";
import { restoreFloatingStickies } from "./focus/floatingStickies";
import { WindowChrome } from "./components/WindowChrome";
import { ItemWindow, type ItemWindowKind } from "./windows/ItemWindow";
import { SplitView } from "./windows/SplitView";
import { restoreDesk } from "./windows/deskStore";
import "./styles/pane-rooms.css";
import "./styles/pane-notes.css";
import { primeAgentSettings } from "./agent/settingsStore";
import { primeTemplates } from "./lib/templates";
import { ensureCloseHandler } from "./lib/windowCloseSave";
import { LiveScreens } from "./lib/LiveScreens";

const params = new URLSearchParams(location.search);
const sticky = params.get("sticky");
const item = params.get("item") as ItemWindowKind | null;

// A WebView reload can return to Home with no editors mounted. Reconnect
// the native close event even on that route.
if (!sticky) ensureCloseHandler();

if (sticky) {
  // A sticky note floating on the desktop in its own small window.
  createRoot(document.getElementById("root")!).render(<StickyWindow id={sticky} />);
} else if (item === "note" || item === "book" || item === "room") {
  // A note, a book or a room in a window of its own, to set beside the main window.
  void Promise.all([primeAgentSettings(), primeTemplates()]).finally(() => {
    createRoot(document.getElementById("root")!).render(
      <StrictMode>
        <ItemWindow kind={item} id={params.get("id") ?? ""} />
        <Backdrop />
        {isTauri() ? <WindowChrome /> : null}
      </StrictMode>
    );
  });
} else {
  // First, so it sees a paste before any part of the page does.
  bridgeClipboardPictures();

  // Saved AI settings and templates are read first, so the screens open with them already in place.
  void Promise.all([primeAgentSettings(), primeTemplates(), restoreDesk()]).finally(() => {
    createRoot(document.getElementById("root")!).render(
      <StrictMode>
        <SplitView><App /></SplitView>
        <Backdrop />
        {isTauri() ? <LiveScreens /> : null}
      </StrictMode>
    );
  });

  // Notes that were floating when the app closed come back where they were.
  if (isTauri() && getCurrentWindow().label === "main") void restoreFloatingStickies();
}
