import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "./styles/themes.css";
import "./styles/app.css";
import App from "./App";
import "./styles/workspace-polish.css";
import "./styles/highlight.css";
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
