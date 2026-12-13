import { useEffect, useState, type JSX } from "react";
import "../styles/desk-lamp.css";

/* Desk lamp: focus lighting, like writing at night under one lamp.
   While it is on, <html> carries the class "lamp-on". The paragraph you are writing stays at full strength,
   the lines next to it are a little dimmer, and the rest of the page, the other folders and notes, the
   toolbars and side panels fall back into shade (see desk-lamp.css). The current paragraph is marked with
   a small generated style rule, so the editor's own DOM content is never changed. */

const PROSE = ".folio-prose .ProseMirror";
const WARM_MS = 760;
const LEAVE_MS = 520;

/** Index of the top-level editor block holding the caret, or -1 when you are not writing. */
function currentBlock(): number {
  const node = window.getSelection()?.anchorNode;
  if (!node) return -1;
  const el = node instanceof Element ? node : node.parentElement;
  const root = el?.closest(PROSE);
  if (!root || !el || !root.contains(document.activeElement)) return -1;
  let block: Element | null = el;
  while (block && block.parentElement !== root) block = block.parentElement;
  return block ? Array.prototype.indexOf.call(root.children, block) : -1;
}

function writeRule(style: HTMLStyleElement, index: number) {
  if (index < 0) { style.textContent = ""; return; }
  const n = index + 1;
  const at = (k: number) => `html.lamp-on ${PROSE} > :nth-child(${k})`;
  style.textContent =
    `html.lamp-on ${PROSE} > * { opacity: var(--lamp-far); }\n` +
    (n > 1 ? `${at(n - 1)}, ` : "") + `${at(n + 1)} { opacity: var(--lamp-near); }\n` +
    `${at(n)} { opacity: 1; }`;
}

export function DeskLamp({ on, strength }: { on: boolean; strength: number }): JSX.Element | null {
  const [mounted, setMounted] = useState(on);

  useEffect(() => {
    if (on) { setMounted(true); return; }
    const t = window.setTimeout(() => setMounted(false), LEAVE_MS);
    return () => window.clearTimeout(t);
  }, [on]);

  // Strength lives on <html> so every dimmed element can read it.
  useEffect(() => {
    document.documentElement.style.setProperty("--lamp-strength", String(Math.min(1, Math.max(0, strength))));
  }, [strength]);

  useEffect(() => {
    const html = document.documentElement;
    if (!on) { html.classList.remove("lamp-on", "lamp-warming"); return; }
    html.classList.add("lamp-on", "lamp-warming");
    const t = window.setTimeout(() => html.classList.remove("lamp-warming"), WARM_MS);
    return () => { window.clearTimeout(t); html.classList.remove("lamp-warming"); };
  }, [on]);

  // Follow the paragraph being written.
  useEffect(() => {
    if (!on) return;
    const style = document.createElement("style");
    style.id = "desk-lamp-current";
    document.head.appendChild(style);
    let last = -2;
    const update = () => {
      const i = currentBlock();
      if (i !== last) { last = i; writeRule(style, i); }
    };
    update();
    document.addEventListener("selectionchange", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      document.removeEventListener("selectionchange", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      style.remove();
    };
  }, [on]);

  if (!mounted) return null;
  return <div className="desk-lamp" data-on={on ? "true" : "false"} aria-hidden="true" />;
}

export default DeskLamp;
