import { EpubArchive, relativeResource } from "./epubArchive";
import type { ReflowDocument } from "./reflow";

function parseXml(source: string) {
  const xml = new DOMParser().parseFromString(source, "application/xml");
  if (xml.getElementsByTagName("parsererror").length) throw Error("This Word document contains damaged XML.");
  return xml;
}
function descendant(el: Element | Document, name: string) {
  return el.getElementsByTagNameNS("*", name)[0];
}
function attr(el: Element | undefined, name: string) {
  return el && Array.from(el.attributes).find(a => a.localName === name)?.value;
}
const imageTypes: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", bmp: "image/bmp" };

/** Reflow the main document in reading order, keeping all input markup inert. */
export async function readDocx(bytes: Uint8Array<ArrayBuffer>, title: string): Promise<ReflowDocument> {
  const archive = new EpubArchive(bytes);
  const path = "word/document.xml";
  const doc = parseXml(await archive.text(path));
  const body = descendant(doc, "body");
  if (!body) throw Error("The Word document has no readable body.");
  const images = new Map<string, string>();
  try {
    const relationships = parseXml(await archive.text("word/_rels/document.xml.rels"));
    for (const rel of relationships.getElementsByTagNameNS("*", "Relationship")) {
      if (rel.getAttribute("TargetMode") === "External" || !rel.getAttribute("Type")?.endsWith("/image")) continue;
      const file = relativeResource(path, rel.getAttribute("Target") || "");
      if (file) images.set(rel.getAttribute("Id") || "", file.path);
    }
  } catch { /* Relationships are optional for text-only documents. */ }
  const heading = (el: Element) => el.localName === "p" && /^(?:heading[1-6]|title)$/i.test(attr(descendant(el, "pStyle"), "val") || "");
  const sections: Element[][] = [];
  const titles: string[] = [];
  let section: Element[] = [], length = 0;
  const flush = () => {
    if (!section.length) return;
    sections.push(section);
    const first = section[0];
    const label = heading(first) ? Array.from(first.getElementsByTagNameNS("*", "t"), n => n.textContent || "").join("") : "";
    titles.push(label || (sections.length === 1 ? title : "Section " + sections.length));
    section = []; length = 0;
  };
  for (const block of body.children) {
    if (block.localName === "sectPr") continue;
    if (section.length && (heading(block) || length >= 12000)) flush();
    section.push(block);
    length += block.textContent?.length ?? 0;
  }
  flush();
  if (!sections.length) throw Error("This Word document is empty.");
  return { titles, paths: sections.map(() => path), load: async (index, options) => {
    const urls = new Map<string, string>();
    const root = document.createElement("article");
    const release = () => { urls.forEach(url => URL.revokeObjectURL(url)); urls.clear(); };
    async function render(source: Element, parent: HTMLElement): Promise<void> {
      const name = source.localName;
      if (name === "t") { parent.append(source.textContent || ""); return; }
      if (name === "tab") { parent.append("\u2003"); return; }
      if (name === "br" || name === "cr") { parent.append(document.createElement("br")); return; }
      if (name === "noBreakHyphen") { parent.append("\u2011"); return; }
      if (name === "softHyphen") { parent.append("\u00ad"); return; }
      if (name === "drawing" || name === "pict") {
        if (options?.textOnly) return;
        const file = images.get(attr(descendant(source, "blip"), "embed") || attr(descendant(source, "imagedata"), "id") || "");
        const mime = file && imageTypes[file.split(".").pop()?.toLowerCase() || ""];
        if (!file || !mime) return;
        try {
          if (!urls.has(file)) urls.set(file, URL.createObjectURL(new Blob([await archive.read(file)], { type: mime })));
          const image = document.createElement("img");
          image.src = urls.get(file)!;
          image.alt = attr(descendant(source, "docPr"), "descr") || "";
          parent.append(image);
        } catch { /* Keep the page readable when an embedded illustration is missing. */ }
        return;
      }
      if (name === "AlternateContent") {
        const alternative = Array.from(source.children).find(e => e.localName === "Choice") || source.firstElementChild;
        if (alternative) for (const child of alternative.children) await render(child, parent);
        return;
      }
      const containers: Record<string, string> = { p: "p", tbl: "table", tr: "tr", tc: "td" };
      let target = parent;
      if (containers[name]) {
        const style = attr(descendant(source, "pStyle"), "val") || "";
        const level = /^heading([1-6])$/i.exec(style)?.[1];
        const tag = name === "p" && heading(source) ? "h" + (level || "1") : containers[name];
        target = document.createElement(tag);
        parent.append(target);
      } else if (name === "r") {
        const properties = Array.from(source.children).find(el => el.localName === "rPr");
        if (properties) for (const [property, tag] of [["b", "strong"], ["i", "em"], ["u", "u"], ["strike", "s"]]) {
          const value = Array.from(properties.children).find(el => el.localName === property);
          if (value && !["false", "0", "none", "off"].includes(attr(value, "val") || "")) {
            const formatted = document.createElement(tag);
            target.append(formatted); target = formatted;
          }
        }
      } else if (!["hyperlink", "ins", "sdt", "sdtContent", "customXml", "smartTag", "fldSimple", "moveTo"].includes(name)) return;
      for (const child of source.children) await render(child, target);
    }
    try {
      for (const block of sections[index]) await render(block, root);
      return { html: root.innerHTML, release };
    } catch (error) { release(); throw error; }
  } };
}
