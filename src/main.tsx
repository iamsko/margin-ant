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
import { bridgeClipboardPictures } from "./lib/clipboardPictures";
import { StickyWindow } from "./focus/StickyWindow";
import { restoreFloatingStickies } from "./focus/floatingStickies";
import { WindowChrome } from "./components/WindowChrome";
import { primeAgentSettings } from "./agent/settingsStore";
import { primeTemplates } from "./lib/templates";

const sticky = new URLSearchParams(location.search).get("sticky");

if (sticky) {
  // A sticky note floating on the desktop in its own small window.
  createRoot(document.getElementById("root")!).render(<StickyWindow id={sticky} />);
} else {
  // First, so it sees a paste before any part of the page does.
  bridgeClipboardPictures();

  // Saved AI settings and templates are read first, so the screens open with them already in place.
  void Promise.all([primeAgentSettings(), primeTemplates()]).finally(() => {
    createRoot(document.getElementById("root")!).render(
      <StrictMode>
        <App />
        {isTauri() ? <WindowChrome /> : null}
      </StrictMode>
    );
  });

  // Notes that were floating when the app closed come back where they were.
  if (isTauri() && getCurrentWindow().label === "main") void restoreFloatingStickies();
}
