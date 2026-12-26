/**
 * sko v3 — Bidirectional Markdown Engine
 *
 * Deterministic, zero-data-loss conversion between TipTap HTML and
 * GitHub-Flavored + Extended Folio Markdown:
 * - Headings (# .. ######), Bold (**), Italic (*), Strikethrough (~~), Underline (<u>)
 * - Inline Code (`) & Fenced Code Blocks (```lang)
 * - Highlights: ==text== <-> <mark data-color="#FEF08A">, custom <mark data-color="...">
 * - Words with their own colour, size or font: <font data-look="" color="red" data-size="1.6" data-font="book"> (see textLook.ts)
 * - Private text: <span data-private="true">...</span> (kept as is both ways; AI only sees [private], see privateText.ts)
 * - Bullet lists, Ordered lists, Interactive Checklists (- [ ] / - [x]) with nesting
 * - GFM Tables (| Col | Col |) with column alignment & escaped pipes
 * - Editorial Callouts (> [!NOTE], TIP, IMPORTANT, WARNING, QUOTE) <-> <div data-callout="...">
 * - Link Cards: ```folio-link\n{...}\n``` <-> <div data-type="link-card" data-link-card="true" ...>
 * - Diagram Blocks: ```folio-diagram\n{...}\n``` <-> <div data-diagram-block="true" ...>
 * - Resizable Images: ![alt](src) + optional <!-- folio-img:{...} --> metadata comment
 */

import { highlightStyle } from "./highlight.ts";
import { penOf, penStyle } from "./pens.ts";
import { wordAttributes, wordStyle } from "./textLook.ts";

const DEFAULT_HIGHLIGHT_COLOR = "#FEF08A";

type CalloutVariantName = "note" | "tip" | "important" | "warning" | "quote";

interface SerializeContext {
  inTable?: boolean;
  inHeading?: boolean;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, "&quot;");
}

// Margin Ant has five looks; Obsidian's other callout kinds take the closest one.
// Anything not listed here, including kinds people invent, is shown as a note.
function normalizeCalloutVariant(raw: string | null | undefined): CalloutVariantName {
  const upper = (raw || "NOTE").trim().toUpperCase();
  switch (upper) {
    case "TIP":
    case "HINT":
    case "SUCCESS":
    case "CHECK":
    case "DONE":
      return "tip";
    case "IMPORTANT":
    case "QUESTION":
    case "HELP":
    case "FAQ":
      return "important";
    case "WARNING":
    case "CAUTION":
    case "DANGER":
    case "ATTENTION":
    case "FAILURE":
    case "FAIL":
    case "MISSING":
    case "ERROR":
    case "BUG":
      return "warning";
    case "QUOTE":
    case "CITE":
      return "quote";
    default:
      return "note";
  }
}

function wrapSymmetricMarker(text: string, marker: string): string {
  if (!text) return "";
  const leading = text.match(/^\s+/)?.[0] ?? "";
  const trailing = text.match(/\s+$/)?.[0] ?? "";
  const core = text.slice(leading.length, text.length - trailing.length);
  if (!core) return text;
  return `${leading}${marker}${core}${marker}${trailing}`;
}

function computeCodeFence(code: string, char = "`"): string {
  const regex = char === "`" ? /`+/g : /~+/g;
  let maxLen = 2;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(code)) !== null) {
    if (match[0].length > maxLen) {
      maxLen = match[0].length;
    }
  }
  return char.repeat(Math.max(3, maxLen + 1));
}

function serializeImageElement(img: Element, fallbackCaption = ""): string {
  const src = img.getAttribute("src") || "";
  if (!src) return "";

  const alt = (img.getAttribute("alt") || "").replace(/\]/g, "\\]");
  const rawW = img.getAttribute("data-width") ?? img.getAttribute("width");
  const rawH = img.getAttribute("data-height") ?? img.getAttribute("height");
  const width = rawW !== null && rawW !== "" && !Number.isNaN(Number(rawW)) ? Number(rawW) : null;
  const height = rawH !== null && rawH !== "" && !Number.isNaN(Number(rawH)) ? Number(rawH) : null;
  const align = img.getAttribute("data-align") || "center";
  const frame = img.getAttribute("data-frame") || "clean";
  const offsetX = Number(img.getAttribute("data-offset-x") || 0) || 0;
  const offsetY = Number(img.getAttribute("data-offset-y") || 0) || 0;
  const caption = img.getAttribute("data-caption") || fallbackCaption || "";
  const z = Number(img.getAttribute("data-z") || 0) || 0;
  const over = img.getAttribute("data-over") === "true";
  const rotate = Number(img.getAttribute("data-rotate") || 0) || 0;

  const hasCustomMeta =
    width !== null ||
    height !== null ||
    align !== "center" ||
    frame !== "clean" ||
    offsetX !== 0 ||
    offsetY !== 0 ||
    z !== 0 ||
    over ||
    rotate !== 0 ||
    caption.length > 0;

  const baseMd = `![${alt}](${src})`;
  if (!hasCustomMeta) {
    return baseMd;
  }

  const meta: Record<string, unknown> = {};
  if (width !== null) meta.width = width;
  if (height !== null) meta.height = height;
  meta.align = align;
  if (frame !== "clean") meta.frame = frame;
  if (offsetX !== 0) meta.offsetX = offsetX;
  if (offsetY !== 0) meta.offsetY = offsetY;
  if (z !== 0) meta.z = z;
  if (over) meta.over = true;
  if (rotate !== 0) meta.rotate = rotate;
  if (caption.length > 0) meta.caption = caption;

  return `${baseMd} <!-- folio-img:${JSON.stringify(meta)} -->`;
}

type RawWords = { colour?: unknown; size?: unknown; font?: unknown };
const wordTag = (attributes: Record<string, string>) =>
  "<font" + Object.entries(attributes).map(([name, value]) => ` ${name}="${escapeAttr(value)}"`).join("");

/** Words with a look of their own, as Markdown. A <font> tag, not a <span>, so it can never be mistaken for private text. */
export function wordLookMarkdown(look: RawWords, inner: string): string {
  const attributes = wordAttributes(look);
  return attributes && inner ? `${wordTag(attributes)}>${inner}</font>` : inner;
}

/** The look written in a <font data-look> tag's attributes. */
function readWords(attribute: (name: string) => string | null | undefined): RawWords {
  return { colour: attribute("color"), size: Number(attribute("data-size") || NaN), font: attribute("data-font") };
}

function serializeInlineChildren(parent: Node, ctx: SerializeContext = {}): string {
  let out = "";
  parent.childNodes.forEach((child) => {
    out += serializeInlineNode(child, ctx);
  });
  return out;
}

function serializeInlineNode(node: Node, ctx: SerializeContext = {}): string {
  if (node.nodeType === Node.TEXT_NODE) {
    const raw = (node.nodeValue || "").replace(/\u00a0/g, " ");
    return ctx.inTable ? raw.replace(/\|/g, "\\|") : raw;
  }

  if (node.nodeType !== Node.ELEMENT_NODE) {
    return "";
  }

  const el = node as Element;
  const tag = el.tagName.toUpperCase();

  if (tag === "BR") {
    if (ctx.inTable || ctx.inHeading) {
      return "<br>";
    }
    return "  \n";
  }

  if (tag === "IMG") {
    const md = serializeImageElement(el);
    return ctx.inTable ? md.replace(/\|/g, "\\|") : md;
  }

  if (tag === "CODE") {
    const codeText = el.textContent || "";
    const escaped = ctx.inTable ? codeText.replace(/\|/g, "\\|") : codeText;
    if (escaped.includes("`")) {
      return `\`\` ${escaped} \`\``;
    }
    return `\`${escaped}\``;
  }

  const inner = serializeInlineChildren(el, ctx);

  switch (tag) {
    case "STRONG":
    case "B":
      return wrapSymmetricMarker(inner, "**");
    case "EM":
    case "I":
      return wrapSymmetricMarker(inner, "*");
    case "S":
    case "DEL":
    case "STRIKE":
      return wrapSymmetricMarker(inner, "~~");
    case "U":
      return inner ? `<u>${inner}</u>` : "";
    case "MARK": {
      if (!inner) return "";
      const rawColor = (el.getAttribute("data-color") || "").trim();
      const pen = penOf(el.getAttribute("data-pen"));
      if (pen !== "marker") return `<mark data-color="${escapeAttr(rawColor || DEFAULT_HIGHLIGHT_COLOR)}" data-pen="${pen}">${inner}</mark>`;
      if (!rawColor || rawColor.toUpperCase() === DEFAULT_HIGHLIGHT_COLOR) {
        return wrapSymmetricMarker(inner, "==");
      }
      return `<mark data-color="${escapeAttr(rawColor)}">${inner}</mark>`;
    }
    case "FONT":
      return el.hasAttribute("data-look") ? wordLookMarkdown(readWords((name) => el.getAttribute(name)), inner) : inner;
    case "SPAN":
      if (el.hasAttribute("data-private")) return inner ? `<span data-private="true">${inner}</span>` : "";
      return inner;
    case "A": {
      const href = (el.getAttribute("href") || "").trim();
      if (!href) return inner;
      const label = inner || href;
      const safeHref = ctx.inTable ? href.replace(/\|/g, "%7C") : href;
      return `[${label}](${safeHref})`;
    }
    default:
      return inner;
  }
}

function serializeListItem(li: Element, prefix: string, childIndent: string): string {
  const textParts: string[] = [];
  const nestedLists: string[] = [];

  const processContainer = (container: Element) => {
    Array.from(container.childNodes).forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        const txt = (child.nodeValue || "").trim();
        if (txt) textParts.push(txt);
        return;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) return;
      const childEl = child as Element;
      const cTag = childEl.tagName.toUpperCase();

      if (cTag === "LABEL" || cTag === "INPUT") {
        return;
      }
      if (cTag === "DIV" && !childEl.hasAttribute("data-callout") && !childEl.hasAttribute("data-diagram-block")) {
        processContainer(childEl);
        return;
      }
      if (cTag === "UL" || cTag === "OL") {
        const subMd = serializeBlockElement(childEl);
        if (subMd) {
          nestedLists.push(
            subMd
              .split("\n")
              .map((line) => `${childIndent}${line}`)
              .join("\n")
          );
        }
        return;
      }
      if (cTag === "P") {
        const pText = serializeInlineChildren(childEl).trim();
        if (pText) textParts.push(pText);
        return;
      }
      const heading = /^H([1-6])$/.exec(cTag);
      if (heading) {
        const text = serializeInlineChildren(childEl).trim();
        textParts.push(`${"#".repeat(Number(heading[1]))} ${text}`);
        return;
      }

      const inline = serializeInlineNode(childEl).trim();
      if (inline) textParts.push(inline);
    });
  };

  processContainer(li);

  const firstLine = `${prefix}${textParts.join(" ")}`.trimEnd();
  if (nestedLists.length > 0) {
    return `${firstLine}\n${nestedLists.join("\n")}`;
  }
  return firstLine;
}

function serializeTableElement(table: Element): string {
  const rows = Array.from(table.querySelectorAll("tr"));
  if (rows.length === 0) return "";

  const matrix: string[][] = [];
  const alignments: Array<"left" | "center" | "right" | null> = [];

  rows.forEach((tr, rowIdx) => {
    const cells = Array.from(tr.children).filter((c) => {
      const t = c.tagName.toUpperCase();
      return t === "TH" || t === "TD";
    });

    const rowData: string[] = [];
    cells.forEach((cell, colIdx) => {
      if (rowIdx === 0) {
        const htmlEl = cell as HTMLElement;
        const alignAttr = (
          htmlEl.style?.textAlign ||
          cell.getAttribute("align") ||
          ""
        ).toLowerCase();
        if (alignAttr === "center" || alignAttr === "right" || alignAttr === "left") {
          alignments[colIdx] = alignAttr;
        } else {
          alignments[colIdx] = null;
        }
      }

      const pBlocks = Array.from(cell.children).filter(
        (c) => c.tagName.toUpperCase() === "P"
      );
      let cellMd = "";
      if (pBlocks.length > 0) {
        cellMd = pBlocks
          .map((p) => serializeInlineChildren(p, { inTable: true }).trim())
          .filter(Boolean)
          .join("<br>");
      } else {
        cellMd = serializeInlineChildren(cell, { inTable: true }).trim();
      }
      cellMd = cellMd.replace(/\r?\n/g, "<br>");
      rowData.push(cellMd);
    });

    matrix.push(rowData);
  });

  const colCount = Math.max(1, ...matrix.map((r) => r.length));
  const formatRow = (r: string[]) => {
    const padded = Array.from({ length: colCount }, (_, idx) => r[idx] ?? "");
    return `| ${padded.join(" | ")} |`;
  };

  const delimiterCells = Array.from({ length: colCount }, (_, idx) => {
    const a = alignments[idx];
    if (a === "center") return ":---:";
    if (a === "right") return "---:";
    if (a === "left") return ":---";
    return "---";
  });

  const lines: string[] = [];
  lines.push(formatRow(matrix[0] ?? []));
  lines.push(`| ${delimiterCells.join(" | ")} |`);
  for (let i = 1; i < matrix.length; i += 1) {
    lines.push(formatRow(matrix[i]));
  }
  return lines.join("\n");
}

function serializeBlockElement(el: Element): string {
  const tag = el.tagName.toUpperCase();

  if (/^H[1-6]$/.test(tag)) {
    const level = Number(tag.slice(1));
    const text = serializeInlineChildren(el, { inHeading: true }).trim();
    return text ? `${"#".repeat(level)} ${text}` : "";
  }

  if (tag === "P") {
    const elementChildren = Array.from(el.children);
    if (
      elementChildren.length === 1 &&
      elementChildren[0].tagName.toUpperCase() === "IMG" &&
      (el.textContent || "").trim() === ""
    ) {
      return serializeImageElement(elementChildren[0]);
    }
    const content = serializeInlineChildren(el).replace(/[ \t]+$/gm, (m) =>
      m.length >= 2 ? "  " : ""
    );
    return content.trim() ? content : "";
  }

  if (tag === "PRE") {
    const codeEl = el.querySelector("code");
    const classSource = `${codeEl?.className || ""} ${el.className || ""}`;
    const langMatch = classSource.match(/language-([a-zA-Z0-9_+-]+)/);
    const lang =
      langMatch?.[1] ||
      codeEl?.getAttribute("data-language") ||
      el.getAttribute("data-language") ||
      "";
    let rawCode = codeEl ? codeEl.textContent || "" : el.textContent || "";
    if (rawCode.endsWith("\n")) {
      rawCode = rawCode.slice(0, -1);
    }
    const fence = computeCodeFence(rawCode, "`");
    return `${fence}${lang}\n${rawCode}\n${fence}`;
  }

  if (tag === "HR") {
    return "---";
  }

  if (tag === "IMG") {
    return serializeImageElement(el);
  }

  if (tag === "FIGURE") {
    const img = el.querySelector("img");
    if (img) {
      const capEl = el.querySelector("figcaption");
      const capInput = capEl?.querySelector("input") as HTMLInputElement | null;
      const fallbackCap = capInput?.value || capEl?.textContent?.trim() || "";
      return serializeImageElement(img, fallbackCap);
    }
  }

  if (tag === "TABLE") {
    return serializeTableElement(el);
  }

  if (tag === "UL") {
    const isTaskList = el.getAttribute("data-type") === "taskList";
    const items = Array.from(el.children).filter(
      (c) => c.tagName.toUpperCase() === "LI"
    );
    return items
      .map((li) => {
        if (isTaskList || li.getAttribute("data-type") === "taskItem") {
          const dataChecked = li.getAttribute("data-checked");
          const inputEl = li.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
          const checked =
            dataChecked === "true" ||
            dataChecked === "" ||
            Boolean(inputEl?.checked) ||
            Boolean(inputEl?.hasAttribute("checked"));
          return serializeListItem(li, `- [${checked ? "x" : " "}] `, "  ");
        }
        return serializeListItem(li, "- ", "  ");
      })
      .filter(Boolean)
      .join("\n");
  }

  if (tag === "OL") {
    const start = Number(el.getAttribute("start") || 1) || 1;
    const items = Array.from(el.children).filter(
      (c) => c.tagName.toUpperCase() === "LI"
    );
    return items
      .map((li, idx) => serializeListItem(li, `${start + idx}. `, "   "))
      .filter(Boolean)
      .join("\n");
  }

  if (tag === "BLOCKQUOTE") {
    const inner = serializeChildBlocks(el);
    if (!inner) return ">";
    return inner
      .split("\n")
      .map((line) => (line.length > 0 ? `> ${line}` : ">"))
      .join("\n");
  }

  if (tag === "DIV") {
    if (el.hasAttribute("data-callout")) {
      const variant = normalizeCalloutVariant(el.getAttribute("data-callout")).toUpperCase();
      const inner = serializeChildBlocks(el);
      if (!inner) {
        return `> [!${variant}]`;
      }
      const quotedBody = inner
        .split("\n")
        .map((line) => (line.length > 0 ? `> ${line}` : ">"))
        .join("\n");
      return `> [!${variant}]\n${quotedBody}`;
    }

    if (
      el.getAttribute("data-type") === "image-gallery" ||
      el.hasAttribute("data-image-gallery")
    ) {
      const rawGallery = el.getAttribute("data-gallery") ?? "";
      if (rawGallery) {
        try {
          const parsed = JSON.parse(rawGallery);
          return `\`\`\`folio-gallery\n${JSON.stringify(parsed)}\n\`\`\``;
        } catch {
          // fall through
        }
      }
      return "";
    }

    if (
      el.getAttribute("data-type") === "link-card" ||
      el.hasAttribute("data-link-card")
    ) {
      const url = el.getAttribute("url") ?? el.getAttribute("data-url") ?? "";
      const title = el.getAttribute("title") ?? el.getAttribute("data-title") ?? "";
      const description =
        el.getAttribute("description") ?? el.getAttribute("data-description") ?? "";
      const siteName =
        el.getAttribute("siteName") ??
        el.getAttribute("sitename") ??
        el.getAttribute("data-site-name") ??
        "";
      const faviconUrl =
        el.getAttribute("faviconUrl") ??
        el.getAttribute("faviconurl") ??
        el.getAttribute("data-favicon-url") ??
        null;
      const imageUrl =
        el.getAttribute("imageUrl") ??
        el.getAttribute("imageurl") ??
        el.getAttribute("data-image-url") ??
        null;

      const payload: Record<string, unknown> = {
        url,
        title,
        description,
        siteName,
        faviconUrl: faviconUrl || null,
      };
      if (imageUrl) {
        payload.imageUrl = imageUrl;
      }
      const jsonStr = JSON.stringify(payload);
      const fence = computeCodeFence(jsonStr, "`");
      return `${fence}folio-link\n${jsonStr}\n${fence}`;
    }

    return serializeChildBlocks(el);
  }

  const fallbackInline = serializeInlineChildren(el).trim();
  return fallbackInline;
}

function serializeChildBlocks(root: Element): string {
  const blocks: string[] = [];
  Array.from(root.childNodes).forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const txt = (node.nodeValue || "").trim();
      if (txt) blocks.push(txt);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const blockMd = serializeBlockElement(node as Element);
    if (blockMd !== "") {
      blocks.push(blockMd);
    }
  });
  return blocks.join("\n\n");
}

export function htmlToMarkdown(html: string): string {
  if (!html || !html.trim()) return "";
  if (typeof DOMParser === "undefined") {
    return html.trim();
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");
  return serializeChildBlocks(doc.body).trim();
}

/* ============================================================================
   Markdown -> TipTap HTML Parser
   ============================================================================ */

function buildImageHtml(
  alt: string,
  src: string,
  titleAttr: string | undefined,
  metaJson: string | undefined
): string {
  let meta: Record<string, unknown> = {};
  if (metaJson) {
    try {
      const parsed = JSON.parse(metaJson);
      if (parsed && typeof parsed === "object") {
        meta = parsed as Record<string, unknown>;
      }
    } catch {
      // Ignore malformed metadata comment
    }
  }

  const attrs: string[] = [
    `src="${escapeAttr(src)}"`,
    `alt="${escapeAttr(alt.replace(/\\\]/g, "]"))}"`,
  ];
  if (titleAttr) {
    attrs.push(`title="${escapeAttr(titleAttr)}"`);
  }

  if (typeof meta.width === "number" && meta.width > 0) {
    attrs.push(`data-width="${meta.width}"`, `width="${meta.width}"`);
  }
  if (typeof meta.height === "number" && meta.height > 0) {
    attrs.push(`data-height="${meta.height}"`, `height="${meta.height}"`);
  }
  const align = typeof meta.align === "string" && meta.align ? meta.align : "center";
  attrs.push(`data-align="${escapeAttr(align)}"`);

  if (typeof meta.frame === "string" && meta.frame && meta.frame !== "clean") {
    attrs.push(`data-frame="${escapeAttr(meta.frame)}"`);
  }
  if (typeof meta.offsetX === "number" && meta.offsetX !== 0) {
    attrs.push(`data-offset-x="${meta.offsetX}"`);
  }
  if (typeof meta.offsetY === "number" && meta.offsetY !== 0) {
    attrs.push(`data-offset-y="${meta.offsetY}"`);
  }
  if (typeof meta.z === "number" && meta.z !== 0) {
    attrs.push(`data-z="${meta.z}"`);
  }
  if (typeof meta.rotate === "number" && meta.rotate !== 0) {
    attrs.push(`data-rotate="${meta.rotate}"`);
  }
  if (meta.over === true) {
    attrs.push('data-over="true"');
  }
  if (typeof meta.caption === "string" && meta.caption.length > 0) {
    attrs.push(`data-caption="${escapeAttr(meta.caption)}"`);
  }

  return `<img ${attrs.join(" ")}>`;
}

function parseInlineFormatting(raw: string): string {
  const stash: string[] = [];
  const putStash = (html: string): string => {
    const token = `\u0000FOLIOSTASH${stash.length}\u0000`;
    stash.push(html);
    return token;
  };

  let s = raw;

  // 1. Stash inline code (`...` or `` ... ``)
  s = s.replace(/``([\s\S]+?)``/g, (_, code: string) => {
    const trimmed =
      code.startsWith(" ") && code.endsWith(" ") && code.length >= 2
        ? code.slice(1, -1)
        : code;
    return putStash(`<code>${escapeHtml(trimmed)}</code>`);
  });
  s = s.replace(/`([^`\n]+)`/g, (_, code: string) =>
    putStash(`<code>${escapeHtml(code)}</code>`)
  );

  // 2. Stash inline images ![alt](src) + optional <!-- folio-img:{...} -->
  s = s.replace(
    /!\[((?:\\\]|[^\]])*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)(?:\s*<!--\s*folio-img:(\{[\s\S]*?\})\s*-->)?/g,
    (_, alt: string, src: string, titleAttr?: string, metaJson?: string) =>
      putStash(buildImageHtml(alt, src, titleAttr, metaJson))
  );

  // 4. Stash standard Markdown links [label](url)
  s = s.replace(
    /\[([^\[\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g,
    (_, label: string, href: string, titleAttr?: string) => {
      const parsedLabel = parseInlineFormatting(label);
      const tAttr = titleAttr ? ` title="${escapeAttr(titleAttr)}"` : "";
      return putStash(
        `<a href="${escapeAttr(href)}" rel="noopener noreferrer"${tAttr}>${parsedLabel}</a>`
      );
    }
  );

  // 5. Handle supported inline HTML tags (<span data-private>, <u>, <mark>, <br>) before escaping raw HTML
  s = s.replace(/<br\s*\/?>/gi, () => putStash("<br>"));
  // Private text first, so marks written inside it are kept inside it.
  s = s.replace(/<span\b[^>]*?\sdata-private(?=[\s=>\/])[^>]*>([\s\S]*?)<\/span>/gi, (_, inner: string) =>
    putStash(`<span data-private="true" class="private-text">${parseInlineFormatting(inner)}</span>`)
  );
  s = s.replace(/<u>([\s\S]*?)<\/u>/gi, (_, inner: string) =>
    putStash(`<u>${parseInlineFormatting(inner)}</u>`)
  );
  s = s.replace(
    /<mark(?:\s+data-color="([^"]*)")?([^>]*)>([\s\S]*?)<\/mark>/gi,
    (_, colorAttr: string | undefined, rest: string, inner: string) => {
      const color = (colorAttr || DEFAULT_HIGHLIGHT_COLOR).trim();
      const pen = penOf(/\sdata-pen="([a-z]+)"/i.exec(rest)?.[1]);
      if (pen !== "marker" && /^#[0-9a-f]{6}$/i.test(color)) {
        return putStash(`<mark data-color="${color}" data-pen="${pen}" style="${penStyle(pen, color)}">${parseInlineFormatting(inner)}</mark>`);
      }
      return putStash(
        `<mark data-color="${escapeAttr(color)}" style="${escapeAttr(highlightStyle(color))}">${parseInlineFormatting(inner)}</mark>`
      );
    }
  );
  s = s.replace(/<font\b([^>]*\sdata-look(?=[\s=>])[^>]*)>([\s\S]*?)<\/font>/gi, (_, tag: string, inner: string) => {
    const look = readWords((name) => new RegExp(`\\s${name}="([^"]*)"`, "i").exec(tag)?.[1]);
    const attributes = wordAttributes(look);
    const words = parseInlineFormatting(inner);
    return putStash(attributes ? `${wordTag(attributes)} style="${escapeAttr(wordStyle(look))}">${words}</font>` : words);
  });

  // 6. Escape remaining plain text HTML characters
  s = escapeHtml(s);

  // 7. Apply inline Markdown emphasis, strikethrough, and ==highlights==
  // The signs must touch the words they format, so "a == b" and "2 ** 8" stay as written.
  s = s.replace(/==(?=[^\s=])([^=\n]*?[^\s=])==/g, (_, inner: string) =>
    putStash(
      `<mark data-color="${DEFAULT_HIGHLIGHT_COLOR}" style="${highlightStyle(DEFAULT_HIGHLIGHT_COLOR)}">${inner}</mark>`
    )
  );
  s = s.replace(/\*\*\*(?=[^\s*])([^\n*]*?[^\s*])\*\*\*/g, "<strong><em>$1</em></strong>");
  s = s.replace(/\*\*(?=[^\s*])([^\n*]*?[^\s*])\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(?<![a-zA-Z0-9])__([^\n_]+?)__(?![a-zA-Z0-9])/g, "<strong>$1</strong>");
  s = s.replace(/(?<!\*)\*([^\s*](?:[^\n*]*?[^\s*])?)\*(?!\*)/g, "<em>$1</em>");
  s = s.replace(
    /(?<![a-zA-Z0-9_])_([^\s_](?:[^\n_]*?[^\s_])?)_(?![a-zA-Z0-9_])/g,
    "<em>$1</em>"
  );
  s = s.replace(/~~([^\n~]+?)~~/g, "<s>$1</s>");

  // 8. Restore stashed HTML tokens (loop in case of nested stashes)
  let guard = 0;
  while (s.includes("\u0000FOLIOSTASH") && guard < 12) {
    s = s.replace(/\u0000FOLIOSTASH(\d+)\u0000/g, (_, idxStr: string) => {
      const idx = Number(idxStr);
      return stash[idx] ?? "";
    });
    guard += 1;
  }

  return s;
}

const STANDALONE_IMAGE_RE =
  /^\s*!\[((?:\\\]|[^\]])*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)\s*(?:<!--\s*folio-img:(\{[\s\S]*?\})\s*-->)?\s*$/;

const HR_LINE_RE =
  /^\s*(?:-\s*-\s*-[-\s]*|_\s*_\s*_[_\s]*|\*\s*\*\s*\*[\*\s]*)$/;

const HEADING_LINE_RE = /^\s*(#{1,6})\s+(.+?)\s*#*$/;

const FENCE_OPEN_RE = /^(\s*)(`{3,}|~{3,})\s*([^\s`~]*).*$/;

const TABLE_DELIMITER_RE =
  /^\s*\|?\s*:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)+\s*\|?\s*$|^\s*\|\s*:?-{3,}:?\s*\|\s*$/;

const TASK_ITEM_RE = /^(\s*)[-*+]\s+\[([ xX])\]\s*(.*)$/;
const BULLET_ITEM_RE = /^(\s*)[-*+]\s+(.*)$/;
const ORDERED_ITEM_RE = /^(\s*)(\d+)\.\s+(.*)$/;

function isTableStart(lines: string[], idx: number): boolean {
  if (idx + 1 >= lines.length) return false;
  const header = lines[idx];
  const delim = lines[idx + 1];
  if (!header.includes("|") || !delim.includes("|")) return false;
  return TABLE_DELIMITER_RE.test(delim);
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (trimmed[i] === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += trimmed[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableBlock(
  lines: string[],
  startIdx: number
): { html: string; nextIdx: number } {
  const headerCells = splitTableRow(lines[startIdx]);
  const delimCells = splitTableRow(lines[startIdx + 1]);
  const colCount = Math.max(headerCells.length, delimCells.length);

  const alignments = Array.from({ length: colCount }, (_, idx) => {
    const raw = (delimCells[idx] || "").trim();
    const startsColon = raw.startsWith(":");
    const endsColon = raw.endsWith(":");
    if (startsColon && endsColon) return "center";
    if (endsColon) return "right";
    if (startsColon) return "left";
    return null;
  });

  const renderCellContent = (rawCell: string): string => {
    const parts = rawCell.split(/<br\s*\/?>/i);
    if (parts.length <= 1) {
      return `<p>${parseInlineFormatting(rawCell)}</p>`;
    }
    return parts.map((p) => `<p>${parseInlineFormatting(p.trim())}</p>`).join("");
  };

  const thHtml = Array.from({ length: colCount }, (_, idx) => {
    const align = alignments[idx];
    const styleAttr = align ? ` style="text-align: ${align}"` : "";
    return `<th${styleAttr}>${renderCellContent(headerCells[idx] ?? "")}</th>`;
  }).join("");

  const bodyRowsHtml: string[] = [];
  let i = startIdx + 2;
  while (i < lines.length) {
    const rowLine = lines[i];
    if (!rowLine.trim() || !rowLine.includes("|") || FENCE_OPEN_RE.test(rowLine)) {
      break;
    }
    const rowCells = splitTableRow(rowLine);
    const tdHtml = Array.from({ length: colCount }, (_, idx) => {
      const align = alignments[idx];
      const styleAttr = align ? ` style="text-align: ${align}"` : "";
      return `<td${styleAttr}>${renderCellContent(rowCells[idx] ?? "")}</td>`;
    }).join("");
    bodyRowsHtml.push(`<tr>${tdHtml}</tr>`);
    i += 1;
  }

  const tbody = bodyRowsHtml.length > 0 ? `<tbody>${bodyRowsHtml.join("")}</tbody>` : "";
  return {
    html: `<table><thead><tr>${thHtml}</tr></thead>${tbody}</table>`,
    nextIdx: i,
  };
}

type ListKind = "task" | "bullet" | "ordered";

interface ParsedListLine {
  indent: number;
  kind: ListKind;
  checked?: boolean;
  orderStart?: number;
  text: string;
}

function matchListLine(line: string): ParsedListLine | null {
  if (HR_LINE_RE.test(line)) return null;

  const taskMatch = line.match(TASK_ITEM_RE);
  if (taskMatch) {
    return {
      indent: taskMatch[1].replace(/\t/g, "  ").length,
      kind: "task",
      checked: taskMatch[2].toLowerCase() === "x",
      text: taskMatch[3],
    };
  }

  const bulletMatch = line.match(BULLET_ITEM_RE);
  if (bulletMatch) {
    return {
      indent: bulletMatch[1].replace(/\t/g, "  ").length,
      kind: "bullet",
      text: bulletMatch[2],
    };
  }

  const orderedMatch = line.match(ORDERED_ITEM_RE);
  if (orderedMatch) {
    return {
      indent: orderedMatch[1].replace(/\t/g, "  ").length,
      kind: "ordered",
      orderStart: Number(orderedMatch[2]) || 1,
      text: orderedMatch[3],
    };
  }

  return null;
}

function parseListBlock(
  lines: string[],
  startIdx: number
): { html: string; nextIdx: number } {
  const first = matchListLine(lines[startIdx]);
  if (!first) {
    return { html: "", nextIdx: startIdx + 1 };
  }

  const baseIndent = first.indent;
  const listKind = first.kind;
  const startNum = first.orderStart ?? 1;

  const itemsHtml: string[] = [];
  let i = startIdx;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      // Check if next non-empty line continues the same list
      if (i + 1 < lines.length) {
        const nextParsed = matchListLine(lines[i + 1]);
        if (nextParsed && nextParsed.indent >= baseIndent) {
          i += 1;
          continue;
        }
      }
      break;
    }

    const parsed = matchListLine(line);
    if (!parsed) {
      break;
    }

    if (parsed.indent < baseIndent) {
      break;
    }

    if (parsed.indent === baseIndent && parsed.kind !== listKind) {
      break;
    }

    if (parsed.indent > baseIndent) {
      // Orphan deeper indent at start -> parse nested list and attach to previous item if any
      const sub = parseListBlock(lines, i);
      if (itemsHtml.length > 0) {
        const prev = itemsHtml.pop()!;
        itemsHtml.push(prev.replace(/<\/li>$/, `${sub.html}</li>`));
      }
      i = sub.nextIdx;
      continue;
    }

    // Same level item
    const itemHeading = listKind === "task" ? /^(#{1,6})\s+(.+)$/.exec(parsed.text) : null;
    const itemTextHtml = itemHeading
      ? `<h${itemHeading[1].length}>${parseInlineFormatting(itemHeading[2])}</h${itemHeading[1].length}>`
      : `<p>${parseInlineFormatting(parsed.text)}</p>`;
    i += 1;

    // Collect nested lists under this item
    let nestedHtml = "";
    while (i < lines.length) {
      if (!lines[i].trim()) {
        if (i + 1 < lines.length) {
          const peek = matchListLine(lines[i + 1]);
          if (peek && peek.indent > baseIndent) {
            i += 1;
            continue;
          }
        }
        break;
      }
      const nextItem = matchListLine(lines[i]);
      if (nextItem && nextItem.indent > baseIndent) {
        const sub = parseListBlock(lines, i);
        nestedHtml += sub.html;
        i = sub.nextIdx;
      } else {
        break;
      }
    }

    if (listKind === "task") {
      const checkedStr = parsed.checked ? "true" : "false";
      itemsHtml.push(
        `<li data-type="taskItem" data-checked="${checkedStr}">${itemTextHtml}${nestedHtml}</li>`
      );
    } else {
      itemsHtml.push(`<li>${itemTextHtml}${nestedHtml}</li>`);
    }
  }

  if (listKind === "task") {
    return {
      html: `<ul data-type="taskList">${itemsHtml.join("")}</ul>`,
      nextIdx: i,
    };
  }
  if (listKind === "ordered") {
    const startAttr = startNum !== 1 ? ` start="${startNum}"` : "";
    return {
      html: `<ol${startAttr}>${itemsHtml.join("")}</ol>`,
      nextIdx: i,
    };
  }
  return {
    html: `<ul>${itemsHtml.join("")}</ul>`,
    nextIdx: i,
  };
}

function parseFencedBlock(
  lang: string,
  rawBody: string
): string {
  const normalizedLang = lang.trim().toLowerCase();

  if (normalizedLang === "folio-gallery") {
    try {
      const parsed = JSON.parse(rawBody.trim());
      if (parsed && typeof parsed === "object") {
        return `<div data-type="image-gallery" data-image-gallery="true" data-gallery="${escapeAttr(JSON.stringify(parsed))}"></div>`;
      }
    } catch {
      // Fallback to regular code block if JSON is invalid
    }
  }

  if (normalizedLang === "folio-link") {
    try {
      const parsed = JSON.parse(rawBody.trim()) as Record<string, unknown>;
      const url = typeof parsed.url === "string" ? parsed.url : "";
      const title = typeof parsed.title === "string" ? parsed.title : "";
      const description =
        typeof parsed.description === "string" ? parsed.description : "";
      const siteName =
        typeof parsed.siteName === "string" ? parsed.siteName : "";
      const faviconUrl =
        typeof parsed.faviconUrl === "string" && parsed.faviconUrl
          ? parsed.faviconUrl
          : null;
      const imageUrl =
        typeof parsed.imageUrl === "string" && parsed.imageUrl
          ? parsed.imageUrl
          : null;

      const attrs: string[] = [
        `data-type="link-card"`,
        `data-link-card="true"`,
        `url="${escapeAttr(url)}"`,
        `title="${escapeAttr(title)}"`,
        `description="${escapeAttr(description)}"`,
        `siteName="${escapeAttr(siteName)}"`,
      ];
      if (faviconUrl) {
        attrs.push(`faviconUrl="${escapeAttr(faviconUrl)}"`);
      }
      if (imageUrl) {
        attrs.push(`imageUrl="${escapeAttr(imageUrl)}"`);
      }
      return `<div ${attrs.join(" ")}>${escapeHtml(title || url)}</div>`;
    } catch {
      // Fallback to regular code block if JSON is invalid
    }
  }

  const classAttr = lang.trim()
    ? ` class="language-${escapeAttr(lang.trim())}"`
    : "";
  return `<pre><code${classAttr}>${escapeHtml(rawBody)}</code></pre>`;
}

function isBlockBoundary(lines: string[], idx: number): boolean {
  const line = lines[idx];
  if (!line.trim()) return true;
  if (FENCE_OPEN_RE.test(line)) return true;
  if (HR_LINE_RE.test(line)) return true;
  if (HEADING_LINE_RE.test(line)) return true;
  if (STANDALONE_IMAGE_RE.test(line)) return true;
  if (/^\s*>/.test(line)) return true;
  if (isTableStart(lines, idx)) return true;
  if (matchListLine(line) !== null) return true;
  if (
    /^\s*<div\s+[^>]*(?:data-callout|data-diagram-block|data-link-card|data-type="link-card"|data-image-gallery|data-type="image-gallery")/i.test(
      line
    )
  ) {
    return true;
  }
  return false;
}

export interface MarkdownOptions {
  /** Show every new line as a new line, as Obsidian does. Used for pasted notes. */
  keepLineBreaks?: boolean;
}

function parseBlocks(lines: string[], options: MarkdownOptions = {}): string {
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 1. Skip blank lines
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 2. Fenced code block (``` or ~~~)
    const fenceMatch = line.match(FENCE_OPEN_RE);
    if (fenceMatch) {
      const fenceSeq = fenceMatch[2];
      const fenceChar = fenceSeq[0];
      const fenceLen = fenceSeq.length;
      const lang = fenceMatch[3] || "";
      const closeRe = new RegExp(`^\\s*${fenceChar === "`" ? "`" : "~"}{${fenceLen},}\\s*$`);
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        i += 1; // Consume closing fence
      }
      out.push(parseFencedBlock(lang, codeLines.join("\n")));
      continue;
    }

    // 3. Preserved custom Folio HTML blocks if written directly
    if (
      /^\s*<div\s+[^>]*(?:data-callout|data-diagram-block|data-link-card|data-type="link-card")/i.test(
        line
      )
    ) {
      const rawBlockLines: string[] = [line];
      i += 1;
      while (
        i < lines.length &&
        !rawBlockLines[rawBlockLines.length - 1].includes("</div>")
      ) {
        rawBlockLines.push(lines[i]);
        i += 1;
      }
      out.push(rawBlockLines.join("\n"));
      continue;
    }

    // 4. GFM Table (check before HR since delimiter is on line i+1)
    if (isTableStart(lines, i)) {
      const tbl = parseTableBlock(lines, i);
      out.push(tbl.html);
      i = tbl.nextIdx;
      continue;
    }

    // 5. Horizontal Rule
    if (HR_LINE_RE.test(line)) {
      out.push("<hr>");
      i += 1;
      continue;
    }

    // 6. ATX Headings
    const headingMatch = line.match(HEADING_LINE_RE);
    if (headingMatch) {
      const level = headingMatch[1].length;
      out.push(`<h${level}>${parseInlineFormatting(headingMatch[2])}</h${level}>`);
      i += 1;
      continue;
    }

    // 7. Standalone Image block
    const imgMatch = line.match(STANDALONE_IMAGE_RE);
    if (imgMatch) {
      out.push(buildImageHtml(imgMatch[1], imgMatch[2], imgMatch[3], imgMatch[4]));
      i += 1;
      continue;
    }

    // 8. Callout (> [!NOTE]) or Blockquote (>)
    if (/^\s*>/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }

      // "+" and "-" after the kind are Obsidian's fold marks.
      const calloutHeader = quoteLines[0]?.match(/^\[!([A-Za-z][\w-]*)\][+-]?(?:\s+(.*))?$/);
      if (calloutHeader) {
        const variant = normalizeCalloutVariant(calloutHeader[1]);
        const heading = (calloutHeader[2] || "").trim();
        const headingHtml = heading ? `<p>${parseInlineFormatting(`**${heading}**`)}</p>` : "";
        const innerHtml = headingHtml + parseBlocks(quoteLines.slice(1), options) || "<p></p>";
        out.push(`<div data-callout="${variant}">${innerHtml}</div>`);
      } else {
        const innerHtml = parseBlocks(quoteLines, options) || "<p></p>";
        out.push(`<blockquote>${innerHtml}</blockquote>`);
      }
      continue;
    }

    // 9. Lists (Bullet, Ordered, Checklist)
    if (matchListLine(line) !== null) {
      const lst = parseListBlock(lines, i);
      out.push(lst.html);
      i = lst.nextIdx;
      continue;
    }

    // 10. Paragraph
    const paraLines: string[] = [];
    while (i < lines.length && !isBlockBoundary(lines, i)) {
      paraLines.push(lines[i]);
      i += 1;
    }
    if (paraLines.length > 0) {
      let combined = "";
      for (let p = 0; p < paraLines.length; p += 1) {
        const pLine = paraLines[p];
        const isLast = p === paraLines.length - 1;
        if (!isLast && (options.keepLineBreaks || /\s{2,}$/.test(pLine) || /\\$/.test(pLine))) {
          const cleaned = pLine.replace(/(?:\s{2,}|\\)$/, "");
          combined += `${cleaned.trim()}<br>`;
        } else {
          combined += (p > 0 && !combined.endsWith("<br>") ? " " : "") + pLine.trim();
        }
      }
      out.push(`<p>${parseInlineFormatting(combined)}</p>`);
    }
  }

  return out.join("");
}

export function markdownToHtml(md: string, options?: MarkdownOptions): string {
  if (!md || !md.trim()) return "";
  const normalized = md.replace(/\r\n?/g, "\n");
  return parseBlocks(normalized.split("\n"), options);
}

/* ============================================================================
   Tag Extraction & Reading Statistics
   ============================================================================ */

export { extractTags } from "./tags.ts";

export function computeReadingStats(text: string): {
  words: number;
  chars: number;
  readingMinutes: number;
} {
  if (!text) {
    return { words: 0, chars: 0, readingMinutes: 0 };
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return { words: 0, chars: 0, readingMinutes: 0 };
  }
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  const chars = trimmed.length;
  const readingMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 200));
  return { words, chars, readingMinutes };
}
