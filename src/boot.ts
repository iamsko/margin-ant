// The first script of every window. It gets two things ready before the app itself loads:
// page settings carried over from the other screens (live editing), and the loose-file mods.
import * as React from "react";
import * as ReactDOM from "react-dom";
import * as jsxRuntime from "react/jsx-runtime";
import { isTauri, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { modApi } from "./mods/modApi";
import { loadLooseMods } from "./mods/looseMods";

// What a loose-file mod gets from the app. Mods are built with these left out (scripts/mods.mjs),
// so every mod shares the app's one copy of React.
Object.assign(globalThis, { MarginAnt: { React, ReactDOM, jsxRuntime, api: modApi } });

async function takeCarriedSettings() {
  if (!isTauri() || getCurrentWindow().label !== "main") return;
  const data = await invoke<string | null>("live_edit_take").catch(() => null);
  if (!data) return;
  try {
    const values = JSON.parse(data) as Record<string, string>;
    localStorage.clear();
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
  } catch { /* Nothing usable was carried; the page keeps its own settings. */ }
}

void (async () => {
  await takeCarriedSettings();
  await loadLooseMods();
  await import("./main");
})();
