import { bookFileUrl, type Book } from "./books";
import { invoke } from "@tauri-apps/api/core";

type Matrix = [number, number, number, number, number, number];
type Viewport = { width: number; height: number; transform: Matrix; scale: number };
type TextItem = { str: string; transform: Matrix; width: number; fontName: string };
interface PdfPage {
  getViewport(options: { scale: number }): Viewport;
  getTextContent(): Promise<{
    items: Array<TextItem | { type: string }>;
    styles: Record<string, { ascent?: number; descent?: number; vertical?: boolean }>;
  }>;
  render(options: { canvas: HTMLCanvasElement; canvasContext: CanvasRenderingContext2D; viewport: Viewport }): { promise: Promise<void>; cancel(): void };
}
type PdfDocument = { numPages: number; getPage(number: number): Promise<PdfPage> };
type LoadingTask = { promise: Promise<PdfDocument>; destroy(): Promise<void> };
interface PdfLibrary {
  GlobalWorkerOptions: { workerSrc: string };
  Util: { transform(left: Matrix, right: Matrix): Matrix };
  getDocument(options: Record<string, unknown>): LoadingTask;
}

const assetRoot = new URL("vendor/pdfjs/", document.baseURI).href;
let library: Promise<PdfLibrary> | undefined;
function loadLibrary() {
  if (!library) {
    library = import(/* @vite-ignore */ assetRoot + "pdf.mjs").then((pdf: PdfLibrary) => {
      pdf.GlobalWorkerOptions.workerSrc = assetRoot + "pdf.worker.mjs";
      return pdf;
    }).catch(error => { library = undefined; throw error; });
  }
  return library;
}

type Session = { abort: AbortController; task?: LoadingTask; document: Promise<PdfDocument> };
const sessions = new Map<string, Session>();
export function isPdfPasswordError(error: unknown): error is Error {
  return error instanceof Error && error.name === "PasswordException";
}
function getDocument(id: string, password?: string) {
  const current = sessions.get(id);
  if (current) return current.document;
  const abort = new AbortController();
  const session: Session = { abort, document: open() };
  sessions.set(id, session);
  async function open() {
    try {
      const [pdf, response] = await Promise.all([loadLibrary(), fetch(bookFileUrl(id), { signal: abort.signal })]);
      if (!response.ok) throw new Error("The stored PDF could not be opened.");
      const data = new Uint8Array(await response.arrayBuffer());
      abort.signal.throwIfAborted();
      session.task = pdf.getDocument({
        data, password, isEvalSupported: false, useWorkerFetch: true,
        cMapUrl: assetRoot + "cmaps/", cMapPacked: true,
        standardFontDataUrl: assetRoot + "standard_fonts/",
        wasmUrl: assetRoot + "wasm/", iccUrl: assetRoot + "iccs/",
      });
      return await session.task.promise;
    } catch (error) {
      if (sessions.get(id) === session) releasePdf({ id });
      if (isPdfPasswordError(error)) {
        const locked = new Error(password ? "The password did not open this PDF. Try again." : "Enter the password to open this PDF.");
        locked.name = "PasswordException";
        throw locked;
      }
      throw error;
    }
  }
  return session.document;
}

export async function getPdfInfo(book: Pick<Book, "id">, password?: string) {
  const doc = await getDocument(book.id, password);
  return { pages: doc.numPages };
}

/** A small raster from the open document; thumbnails never build a text layer. */
export async function getPdfThumbnail(book: Pick<Book, "id">, index: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const doc = await getDocument(book.id);
  signal.throwIfAborted();
  const page = await doc.getPage(index + 1);
  signal.throwIfAborted();
  const unit = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(1, 400 / Math.max(unit.width, unit.height)) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The page preview could not be drawn.");
  const render = page.render({ canvas, canvasContext: context, viewport });
  const cancel = () => render.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    await render.promise;
    signal.throwIfAborted();
    return canvas.toDataURL("image/png");
  } finally {
    signal.removeEventListener("abort", cancel);
    canvas.width = canvas.height = 0;
  }
}

type PdfWord = { text: string; x: number; y: number; width: number; height: number };
const readOcr = (id: string, section: number) =>
  invoke<PdfWord[] | null>("get_book_ocr", { bookId: id, section });

/** Preserve the text layer's exact joining convention, without rendering a search thumbnail. */
export async function getPdfSearchText(book: Book, section: number) {
  const page = await (await getDocument(book.id)).getPage(section + 1);
  const content = await page.getTextContent();
  const items = content.items.flatMap(item => "str" in item && item.str.trim() ? [item.str] : []);
  if (items.length) return {text: items.join(" "), scanned: false};
  const words = await readOcr(book.id, section);
  return {text: words?.map(word => word.text).join(" ") ?? "", scanned: words == null};
}

export async function recognizePdfPage(book: Book, section: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const existing = await readOcr(book.id, section);
  if (existing) return existing.map(word => word.text).join(" ");
  const page = await (await getDocument(book.id)).getPage(section + 1);
  const unit = page.getViewport({scale: 1});
  const viewport = page.getViewport({scale: 2000 / Math.max(unit.width, unit.height)});
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(viewport.width));
  canvas.height = Math.max(1, Math.ceil(viewport.height));
  try {
    const context = canvas.getContext("2d", {willReadFrequently: true});
    if (!context) throw Error("The page could not be prepared for text recognition.");
    signal.throwIfAborted();
    await page.render({canvas, canvasContext: context, viewport}).promise;
    signal.throwIfAborted();
    const {data} = context.getImageData(0, 0, canvas.width, canvas.height);
    const gray = new Uint8Array(data.length / 4);
    for (let i = 0; i < gray.length; i++) {
      const p = 4 * i;
      gray[i] = (77 * data[p] + 150 * data[p + 1] + 29 * data[p + 2]) >> 8;
    }
    const chunks: string[] = [];
    for (let i = 0; i < gray.length; i += 8192) chunks.push(String.fromCharCode(...gray.subarray(i, i + 8192)));
    const words = await invoke<PdfWord[]>("recognize_book_page", {
      bookId: book.id, section, width: canvas.width, height: canvas.height, grayscale: btoa(chunks.join("")),
    });
    return words.map(word => word.text).join(" ");
  } finally { canvas.width = canvas.height = 0; }
}

export async function getPdfPage(book: Pick<Book, "id">, index: number, scale: number, targetPixelWidth = 0) {
  const [pdf, doc] = await Promise.all([loadLibrary(), getDocument(book.id)]);
  const page = await doc.getPage(index + 1);
  const unit = page.getViewport({ scale: 1 });
  // Bound canvas memory even for oversized architectural sheets.
  const requestedScale = Math.max(scale, targetPixelWidth / unit.width);
  const viewport = page.getViewport({ scale: Math.min(requestedScale, 8192 / Math.max(unit.width, unit.height), Math.sqrt(12000000 / (unit.width * unit.height))) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("The PDF page could not be drawn.");
  try {
    const [, content] = await Promise.all([
      page.render({ canvas, canvasContext: context, viewport }).promise,
      page.getTextContent(),
    ]);
    const text = content.items.flatMap(item => {
      if (!("str" in item) || !item.str.trim()) return [];
      const matrix = pdf.Util.transform(viewport.transform, item.transform);
      const style = content.styles[item.fontName];
      const height = Math.hypot(matrix[2], matrix[3]);
      const width = Math.abs(item.width * viewport.scale);
      const ascent = (style?.ascent ?? (style?.descent === undefined ? 0.8 : 1 + style.descent)) * height;
      const angle = Math.atan2(matrix[1], matrix[0]) + (style?.vertical ? Math.PI / 2 : 0);
      const sine = Math.sin(angle), cosine = Math.cos(angle);
      const left = matrix[4] + sine * ascent, top = matrix[5] - cosine * ascent;
      const x = [left, left + width * cosine, left - height * sine, left + width * cosine - height * sine];
      const y = [top, top + width * sine, top + height * cosine, top + width * sine + height * cosine];
      return [{ text: item.str, x: Math.min(...x), y: Math.min(...y), width: Math.max(...x) - Math.min(...x), height: Math.max(...y) - Math.min(...y) }];
    });
    if (!text.length) {
      // Recognition is always explicit. A saved scan can then serve selection, narration and searching.
      const recognized = await readOcr(book.id, index).catch(() => null);
      for (const word of recognized ?? []) text.push({text: word.text, x: word.x * viewport.width, y: word.y * viewport.height,
        width: word.width * viewport.width, height: word.height * viewport.height});
    }
    return { width: viewport.width, height: viewport.height, image: canvas.toDataURL("image/png"), text };
  } finally {
    canvas.width = canvas.height = 0;
  }
}

export function releasePdf(book: Pick<Book, "id">) {
  const session = sessions.get(book.id);
  if (!session) return;
  sessions.delete(book.id);
  session.abort.abort();
  void session.task?.destroy().catch(() => {});
}
