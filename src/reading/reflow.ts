import { markdownToHtml } from "../lib/markdown";
import { bookFileUrl, type Book } from "./books";
import { EpubArchive, relativeResource } from "./epubArchive";
import { readDocx } from "./docx";

export interface ReflowPage { html: string; release: () => void }
export interface ReflowDocument {
  titles: string[];
  paths: string[];
  load: (index: number, options?: {textOnly?: boolean}) => Promise<ReflowPage>;
  loadLinkedPage?: (path: string) => Promise<ReflowPage | null>;
}
const allow = new Set("p div section article main aside h1 h2 h3 h4 h5 h6 span br hr blockquote pre code kbd samp var small strong em b i u s sub sup ol ul li dl dt dd table caption thead tbody tfoot tr td th figure figcaption abbr cite q time ruby rt rp bdi bdo a img".split(" "));
const ignore = new Set("head style script iframe object embed form input button select textarea link meta base audio video canvas noscript template".split(" "));
const noRelease = () => {};
const escape = (text: string) => text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
function xml(text: string) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.querySelector("parsererror")) throw Error("This EPUB contains invalid XML.");
  return doc;
}
function xmlElements(parent: Document | Element, localName: string) { return Array.from(parent.getElementsByTagNameNS("*",localName)); }
const attr = (el: Element, key: string) => el.getAttribute(key) || "";
function inertHtml(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content;
}

async function safePage(raw: ParentNode, base: string, archive?: EpubArchive, textOnly = false): Promise<ReflowPage> {
  const host = document.createElement("div");
  const blobs = new Map<string,string>();
  const pending: Array<{el:HTMLImageElement;path:string;mime:string}> = [];
  const walk = (parent: ParentNode, node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) { parent.appendChild(document.createTextNode(node.nodeValue || "")); return; }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const item = node as Element;
    const tag = item.localName.toLowerCase();
    if (ignore.has(tag)) return;
    const isSvgImage = tag === "image" && item.namespaceURI?.includes("svg");
    if (!allow.has(tag) && !isSvgImage) { item.childNodes.forEach(child => walk(parent, child)); return; }
    const output = document.createElement(isSvgImage ? "img" : tag);
    const identifier = attr(item,"id") || (tag === "a" ? attr(item,"name") : "");
    if (identifier) output.dataset.readerAnchor = identifier;
    const dir = attr(item,"dir");
    if (["ltr","rtl","auto"].includes(dir)) output.dir = dir;
    if (item.hasAttribute("lang") || item.hasAttribute("xml:lang")) output.lang = attr(item,"lang") || attr(item,"xml:lang");
    if (tag === "a") {
      const link = relativeResource(base, attr(item,"href"));
      if (link) { output.setAttribute("href","#"); output.dataset.bookPath = link.path; output.dataset.bookAnchor = link.anchor; }
    }
    if (tag === "th" || tag === "td") for (const key of ["colspan","rowspan"]) {
      const n = Number(attr(item,key)); if (n > 1 && n < 100) output.setAttribute(key,String(n));
    }
    if (tag === "ol" && /^-?\d+$/.test(attr(item,"start"))) output.setAttribute("start",attr(item,"start"));
    if (!textOnly && (tag === "img" || isSvgImage)) {
      const img = output as HTMLImageElement;
      img.alt = attr(item,"alt") || "";
      const src = attr(item,"src") || attr(item,"href") || attr(item,"xlink:href");
      if (/^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i.test(src)) img.src = src;
      else if (archive) {
        const p = relativeResource(base,src)?.path;
        const mime = p && ({png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",gif:"image/gif",webp:"image/webp",avif:"image/avif",svg:"image/svg+xml"} as Record<string,string>)[p.split(".").pop()!.toLowerCase()];
        if (p && mime) pending.push({el:img,path:p,mime});
      }
    }
    parent.appendChild(output);
    item.childNodes.forEach(child => walk(output, child));
  };
  raw.childNodes.forEach(node => walk(host, node));
  let consumed = 0;
  for (const {el,path,mime} of pending) {
    if (!blobs.has(path) && archive && consumed < 48 * 1024 * 1024) {
      try {
        const bytes = await archive.read(path);
        consumed += bytes.length;
        if (consumed <= 48 * 1024 * 1024) blobs.set(path, URL.createObjectURL(new Blob([bytes],{type:mime})));
      } catch { /* Retain alt text for unavailable images. */ }
    }
    const src = blobs.get(path); if (src) el.src = src;
  }
  return {html:host.innerHTML, release:() => blobs.forEach(url => URL.revokeObjectURL(url))};
}

async function epubDocument(bytes: Uint8Array<ArrayBuffer>): Promise<ReflowDocument> {
  const archive = new EpubArchive(bytes);
  const container = xml(await archive.text("META-INF/container.xml"));
  const packagePath = xmlElements(container,"rootfile")[0]?.getAttribute("full-path");
  if (!packagePath) throw Error("This EPUB has no package document.");
  const encrypted = new Set<string>();
  if (archive.has("META-INF/encryption.xml")) {
    const encryption = xml(await archive.text("META-INF/encryption.xml"));
    for (const ref of xmlElements(encryption,"CipherReference")) {
      const encryptedPath = relativeResource("container",attr(ref,"URI"))?.path;
      if (encryptedPath) encrypted.add(encryptedPath);
    }
  }
  const locked = () => Error("This EPUB is locked. Import an unlocked copy to read it here.");
  if (encrypted.has(packagePath)) throw locked();
  const opf = xml(await archive.text(packagePath));
  const manifest = new Map<string,Element>();
  xmlElements(opf,"item").forEach(el => manifest.set(attr(el,"id"),el));
  const spine = xmlElements(opf,"itemref").map(ref => manifest.get(attr(ref,"idref")))
    .filter((el):el is Element => Boolean(el)).flatMap(el => {
      const path = relativeResource(packagePath,attr(el,"href"))?.path;
      return path ? [{path,media:attr(el,"media-type").toLowerCase()}] : [];
    });
  const chapters = spine.map(item => item.path);
  if (chapters.some(path => encrypted.has(path))) throw locked();
  if (!chapters.length) throw Error("This EPUB has no readable chapters.");
  const titles = new Map<string,string>();
  const nav = Array.from(manifest.values()).find(el => attr(el,"properties").split(/\s+/).includes("nav"));
  const ncx = Array.from(manifest.values()).find(el => attr(el,"media-type") === "application/x-dtbncx+xml");
  const tocPath = (nav || ncx) && relativeResource(packagePath,attr((nav || ncx)!,"href"))?.path;
  if (tocPath) {
    try {
      const toc = xml(await archive.text(tocPath));
      if (nav) {
        const tocNav = xmlElements(toc,"nav").find(el => attr(el,"epub:type").split(/\s+/).includes("toc")) || toc.documentElement;
        for (const link of xmlElements(tocNav,"a")) {
          const p = relativeResource(tocPath,attr(link,"href"))?.path;
          if (p && !titles.has(p)) titles.set(p,link.textContent?.trim() || "");
        }
      } else {
        for (const point of xmlElements(toc,"navPoint")) {
          const content = xmlElements(point,"content")[0], label = xmlElements(point,"navLabel")[0];
          const p = content && relativeResource(tocPath,attr(content,"src"))?.path;
          if (p && !titles.has(p)) titles.set(p,label?.textContent?.trim() || "");
        }
      }
    } catch { /* The reading order remains available when a TOC is malformed. */ }
  }
  const readPage = async (path: string, media: string, textOnly = false): Promise<ReflowPage> => {
    if (encrypted.has(path)) throw locked();
    if (/^image\/(?:png|jpeg|gif|webp|avif|svg\+xml)$/.test(media)) {
      if (textOnly) return {html: "", release: noRelease};
      const data = await archive.read(path), url = URL.createObjectURL(new Blob([data],{type:media}));
      const image = document.createElement("img"); image.src = url; image.alt = titles.get(path) || "Illustration";
      return { html:image.outerHTML, release:()=>URL.revokeObjectURL(url) };
    }
    const content = await archive.text(path);
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(content) || !/^\s*</.test(content)) throw Error("This EPUB chapter contains unreadable data.");
    const parsed = new DOMParser().parseFromString(content,"application/xhtml+xml");
    if (parsed.querySelector("parsererror") && media !== "text/html") throw Error("This EPUB chapter contains invalid XHTML.");
    const root = media === "text/html" ? inertHtml(content) : xmlElements(parsed,"body")[0] || parsed.documentElement;
    return safePage(root,path,archive,textOnly);
  };
  const resources = new Map<string, string>();
  for (const item of manifest.values()) {
    const local = relativeResource(packagePath,attr(item,"href"));
    if (local) resources.set(local.path,attr(item,"media-type").toLowerCase());
  }
  return {
    paths:chapters, titles:chapters.map((p,i) => titles.get(p) || "Chapter " + (i+1)),
    load: (index, options) => readPage(spine[index].path, spine[index].media, options?.textOnly),
    loadLinkedPage: async path => {
      const media = resources.get(path);
      if (!media || !/^(?:application\/xhtml\+xml|text\/html|image\/(?:png|jpeg|gif|webp|avif|svg\+xml))$/.test(media)) return null;
      return readPage(path, media);
    },
  };
}

function splitReflow(root: ParentNode, fallback: string) {
  const sections: HTMLDivElement[] = [];
  const labels: string[] = [];
  let part = document.createElement("div"), size = 0, hasBody = false;
  const flush = () => {
    if (part.textContent?.trim() || part.querySelector("img,hr,table")) {
      sections.push(part);
      labels.push(part.querySelector("h1,h2,h3")?.textContent?.trim() || (sections.length === 1 ? fallback : "Section " + sections.length));
    }
    part = document.createElement("div"); size = 0; hasBody = false;
  };
  for (const el of Array.from(root.childNodes)) {
    const isHeading = el.nodeType === Node.ELEMENT_NODE && /^(H1|H2)$/i.test((el as Element).tagName);
    if (isHeading && hasBody) flush();
    else if (size > 11000) flush();
    part.appendChild(el); size += (el.textContent || "").trim().length;
    if (!isHeading && (el.textContent?.trim() || (el as Element).tagName === "IMG")) hasBody = true;
  }
  flush();
  if (!sections.length) { sections.push(part);labels.push(fallback); }
  return {sections,labels};
}
export async function readReflow(book: Book, signal: AbortSignal): Promise<ReflowDocument> {
  const response = await fetch(bookFileUrl(book.id),{signal});
  if (!response.ok) throw Error("Could not read this book from your vault.");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (book.format === "epub") return epubDocument(bytes);
  if (book.format === "docx") return readDocx(bytes,book.title);
  const enc = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" : bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : "utf-8";
  const text = new TextDecoder(enc).decode(bytes);
  let root: ParentNode;
  if (book.format === "md") root = inertHtml(markdownToHtml(text));
  else if (book.format === "html") {
    const body = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(text);
    root = inertHtml(body?.[1] ?? text);
  } else {
    root = inertHtml(text.split(/\r?\n\s*\r?\n/).map(p => "<p>" + escape(p).replace(/\r?\n/g,"<br>") + "</p>").join(""));
  }
  const {sections,labels} = splitReflow(root,book.title);
  return { titles:labels,paths:sections.map(() => "document"), load:async (index,options) => {
    const page = await safePage(sections[index],"document",undefined,options?.textOnly);
    return {html:page.html,release:noRelease};
  }};
}
