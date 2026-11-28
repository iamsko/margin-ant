import type { ReflowDocument, ReflowPage } from "./reflow";

const illustration = /\b(?:fig(?:ure)?\.?|map|chart|plate|diagram|illustration|drawing)\s*(?:\d|\b)/i;
const bitmap = /\.(?:png|jpe?g|webp|gif|avif|svg)$/i;
const localImage = (image: HTMLImageElement) => {
  const src = image.getAttribute("src") || "";
  return src.startsWith("blob:") || /^data:image\/(?:png|jpeg|gif|webp|avif);base64,/i.test(src);
};
const clean = (text?: string | null) => (text || "").replace(/\s+/g, " ").trim();

function caption(image: HTMLImageElement, fallback: string) {
  const figure = image.closest("figure");
  const supplied = clean(figure?.querySelector("figcaption")?.textContent);
  const alt = clean(image.alt);
  return supplied || (alt && alt !== "Illustration" ? alt : "") || fallback || "Illustration";
}

export function prepareFoldoutFigures(root: HTMLElement) {
  for (const image of root.querySelectorAll<HTMLImageElement>("img[src]:not(.reader-pdf-image)")) {
    if (!localImage(image)) continue;
    image.dataset.foldoutFigure = "";
    if (!image.closest("a[href]")) {
      image.tabIndex = 0;
      image.setAttribute("role", "button");
      image.setAttribute("aria-label", "Open foldout: " + caption(image, ""));
    }
  }
}

function imageAt(root: ParentNode, anchor: string, hint: boolean) {
  const images = Array.from(root.querySelectorAll<HTMLImageElement>("img[src]")).filter(localImage);
  if (!images.length) return null;
  if (!anchor) {
    const onlyPicture = images.length === 1 && !(root.textContent || "").trim();
    return hint || onlyPicture ? images[0] : null;
  }
  const target = Array.from(root.querySelectorAll<HTMLElement>("[data-reader-anchor]"))
    .find(el => el.dataset.readerAnchor === anchor);
  if (!target) return null;
  const figure = target.closest("figure") || target;
  const inside = images.find(img => figure.contains(img));
  if (inside && (figure.tagName === "FIGURE" || target.tagName === "IMG" || hint ||
    !clean(target.textContent))) return inside;
  if (!hint) return null;
  // Publishers often put the anchor on a caption or an empty marker just before the image.
  for (const marker of [target, target.parentElement]) {
    if (!marker) continue;
    for (const neighbor of [marker.nextElementSibling, marker.previousElementSibling]) {
      const nearby = images.find(img => neighbor?.contains(img));
      if (nearby) return nearby;
    }
  }
  return null;
}

type Illustration = {blob: Blob; caption: string; source?: string};
async function copyIllustration(image: HTMLImageElement, fallback: string): Promise<Illustration | null> {
  if (!localImage(image)) return null;
  // The chapter owns its object URLs and can release them as soon as the reader turns a page.
  const response = await fetch(image.src);
  if (!response.ok) throw Error("Could not read the book’s illustration.");
  return { blob: await response.blob(), caption: caption(image, fallback) };
}

export async function resolveFoldout(node: Element, doc: ReflowDocument | null, section: number) {
  const image = node.closest<HTMLImageElement>("img[data-foldout-figure]");
  const link = node.closest<HTMLAnchorElement>("a[data-book-path]");
  if (!link || !doc) return image ? copyIllustration(image, "") : null;
  const path = link.dataset.bookPath || "";
  const anchor = link.dataset.bookAnchor || "";
  const label = clean(link.textContent);
  const hinted = bitmap.test(path) || illustration.test(label) || /^(?:fig(?:ure)?|map|plate|chart|diagram)[-_.\d]/i.test(anchor);
  const index = doc.paths.indexOf(path);
  // A regular chapter link must continue to navigate even if its destination contains artwork.
  if (hinted || anchor || image) {
    const scan = async (page: ReflowPage | null) => {
      if (!page) return null;
      try {
        const template = document.createElement("template");
        template.innerHTML = page.html;
        const found = imageAt(template.content, anchor, hinted);
        return found ? await copyIllustration(found, label) : null;
      } finally { page.release(); }
    };
    if (doc.loadLinkedPage) {
      const found = await scan(await doc.loadLinkedPage(path));
      if (found) return {...found,source:doc.titles[index] || ""};
    } else if (index >= 0) {
      // HTML and Markdown can split the same source document into multiple reader sections.
      const indices = [section, ...doc.paths.map((_, i) => i).filter(i => i !== section)];
      for (const i of indices) {
        if (doc.paths[i] !== path) continue;
        const found = await scan(await doc.load(i));
        if (found) return {...found,source:doc.titles[i]};
        if (!anchor) break;
      }
    }
  }
  return image ? copyIllustration(image, label) : null;
}
