// Cuts a piece out of the open note, keeping how it looks: headings, bold, highlights, lists, pictures.

const KEEP_TAGS = new Set([
  "P", "BR", "B", "STRONG", "I", "EM", "U", "S", "MARK", "CODE", "PRE", "BLOCKQUOTE", "H1", "H2", "H3", "H4", "H5", "H6",
  "UL", "OL", "LI", "A", "SPAN", "DIV", "IMG", "HR", "TABLE", "THEAD", "TBODY", "TR", "TD", "TH", "SUB", "SUP", "LABEL", "INPUT",
]);
const KEEP_ATTRS = new Set(["class", "style", "src", "alt", "href", "data-type", "data-checked", "data-color", "data-pen", "data-title", "colspan", "rowspan", "type", "checked"]);

/** Keeps only plain formatting from the note; drops scripts, handlers and anything that could run. */
export function cleanClip(html: string): string {
  const box = document.createElement("div");
  box.innerHTML = html;
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (!KEEP_TAGS.has(child.tagName)) {
        // Unknown wrappers keep their text; dangerous ones are removed entirely.
        if (/^(SCRIPT|STYLE|IFRAME|OBJECT|EMBED|LINK|META|svg|SVG|FORM|BUTTON|TEXTAREA|SELECT)$/.test(child.tagName)) child.remove();
        else { walk(child); child.replaceWith(...Array.from(child.childNodes)); }
        continue;
      }
      for (const attr of Array.from(child.attributes)) {
        const value = attr.value.trim().toLowerCase();
        if (!KEEP_ATTRS.has(attr.name) || value.startsWith("javascript:") || (attr.name === "style" && /url\(|expression/.test(value))) child.removeAttribute(attr.name);
      }
      if (child.tagName === "INPUT") { child.setAttribute("disabled", ""); if (child.getAttribute("type") !== "checkbox") child.remove(); }
      if (child.tagName === "A") child.removeAttribute("href");
      walk(child);
    }
  };
  walk(box);
  return box.innerHTML;
}

export type Clip = { text: string; html: string; width: number };

/** The note's editor (not a copy of it inside the Sidekick). */
export function noteEditor(): HTMLElement | null {
  return Array.from(document.querySelectorAll<HTMLElement>(".ProseMirror")).find(el => !el.closest(".sidekick")) ?? null;
}

/** The current selection in the note, as a cut-out. */
export function captureSelection(): Clip | null {
  const sel = window.getSelection();
  const editor = noteEditor();
  if (!sel || sel.isCollapsed || !sel.rangeCount || !editor) return null;
  const range = sel.getRangeAt(0);
  if (!editor.contains(range.commonAncestorContainer)) return null;
  const text = sel.toString().trim();
  if (!text) return null;
  const holder = document.createElement("div");
  holder.appendChild(range.cloneContents());
  const html = cleanClip(holder.innerHTML);
  // As wide as the words were on the page, so it reads like a piece cut out of it.
  const box = range.getBoundingClientRect();
  return { text, html, width: Math.round(Math.min(440, Math.max(220, box.width * 0.6))) };
}

/** Whether a point on screen is on the selected words. */
export function onSelection(x: number, y: number): boolean {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
  return Array.from(sel.getRangeAt(0).getClientRects()).some(r => x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2);
}

/** Wraps the words of each paragraph, heading and list item in a span, so a marker band can follow every line of them. */
export function markWords(html: string): string {
  const box = document.createElement("div");
  box.innerHTML = html;
  for (const el of Array.from(box.querySelectorAll("p, h1, h2, h3, h4, h5, h6, li"))) {
    if (el.querySelector("p, h1, h2, h3, h4, h5, h6, li, ul, ol, table, pre, blockquote") || !el.textContent?.trim()) continue;
    const mark = document.createElement("span");
    mark.className = "sk-mark";
    mark.append(...Array.from(el.childNodes));
    el.append(mark);
  }
  return box.innerHTML;
}
