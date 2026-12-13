import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
import { importImageFromBytes, importImageFromPath, pickImageFiles } from "./api";
import {
  JPEG_QUALITY,
  MAX_IMPORT_BYTES,
  acceptCandidate,
  extensionFor,
  firstStep,
  mayHaveAlpha,
  needsReencode,
  outputCandidates,
  outputFileName,
  targetSize,
  tooLargeMessage,
  unreadableMessage,
  type OutputType,
} from "./imageImportPlan";

export interface LightboxImage {
  src: string;
  alt: string;
  caption: string;
}

export const LIGHTBOX_OPEN_EVENT = "marginant:image-lightbox";

export function openImageLightbox(src: string) {
  window.dispatchEvent(
    new CustomEvent<{ src: string }>(LIGHTBOX_OPEN_EVENT, { detail: { src } })
  );
}

export function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result === "string") {
        resolve(result);
      } else {
        reject(new Error("Could not read image file"));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;

function makeCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function canvasToBlob(canvas: AnyCanvas, type: OutputType): Promise<Blob> {
  const quality = type === "image/jpeg" ? JPEG_QUALITY : undefined;
  if (typeof OffscreenCanvas !== "undefined" && canvas instanceof OffscreenCanvas) {
    return canvas.convertToBlob({ type, quality });
  }
  return new Promise((resolve, reject) =>
    (canvas as HTMLCanvasElement).toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("Could not encode image"))),
      type,
      quality
    )
  );
}

function hasTransparency(
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  width: number,
  height: number
): boolean {
  const data = ctx.getImageData(0, 0, width, height).data;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 255) return true;
  }
  return false;
}

/** Shrink (off the main thread where the browser allows) and re-encode a decoded picture. */
async function reencode(bitmap: ImageBitmap, sourceType: string): Promise<Blob> {
  const { width, height } = targetSize(bitmap.width, bitmap.height);
  const scaled =
    width !== bitmap.width || height !== bitmap.height
      ? await createImageBitmap(bitmap, { resizeWidth: width, resizeHeight: height, resizeQuality: "high" })
      : bitmap;
  try {
    const canvas = makeCanvas(width, height);
    const ctx = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (!ctx) throw new Error("Could not prepare image");
    ctx.drawImage(scaled, 0, 0, width, height);
    const alpha = mayHaveAlpha(sourceType) && hasTransparency(ctx, width, height);
    const candidates = outputCandidates(sourceType, alpha);
    for (let i = 0; i < candidates.length; i++) {
      const blob = await canvasToBlob(canvas, candidates[i]);
      if (acceptCandidate(blob.size, i === candidates.length - 1)) return blob;
    }
    throw new Error("Could not encode image");
  } finally {
    if (scaled !== bitmap) scaled.close();
  }
}

function withExtension(name: string, type: string): string {
  return /\.[A-Za-z0-9]+$/.test(name) ? name : `${name}.${extensionFor(type)}`;
}

/**
 * Get a picture ready to cross IPC: refuse non-pictures and oversized files, and shrink
 * large photos to MAX_LONG_SIDE so a few camera shots do not freeze the UI or bloat the vault.
 */
export async function prepareNoteImage(file: File): Promise<{ filename: string; base64: string }> {
  const type = file.type || "image/png";
  const name = withExtension(file.name || "pasted-image", type);
  const step = firstStep(type, file.size, name);
  if (step.kind === "reject") throw new Error(step.message);
  if (step.kind === "keep") return { filename: name, base64: await fileToBase64(file) };

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    // The browser cannot decode it; store small web formats untouched, refuse the rest.
    if (!needsReencode(type, file.size, 0, 0)) {
      return { filename: name, base64: await fileToBase64(file) };
    }
    throw new Error(unreadableMessage(name));
  }

  try {
    if (!needsReencode(type, file.size, bitmap.width, bitmap.height)) {
      return { filename: name, base64: await fileToBase64(file) };
    }
    let blob: Blob;
    try {
      blob = await reencode(bitmap, type);
    } catch {
      throw new Error(unreadableMessage(name));
    }
    if (blob.size > MAX_IMPORT_BYTES) throw new Error(tooLargeMessage(name, blob.size));
    return { filename: outputFileName(name, blob.type || "image/png"), base64: await fileToBase64(blob) };
  } finally {
    bitmap.close();
  }
}

function cleanAltFromName(name: string): string {
  const base = name.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
  return base.replace(/[-_]+/g, " ").trim();
}

export interface ImportedNoteImage {
  src: string;
  alt: string;
}

/** Pull image File objects from a paste/drop DataTransfer (checking both .files and .items). */
export function extractClipboardImageFiles(data: DataTransfer | null | undefined): File[] {
  if (!data) return [];
  const fromFiles = Array.from(data.files ?? []).filter((f) => f.type.startsWith("image/"));
  if (fromFiles.length > 0) return fromFiles;
  const fromItems: File[] = [];
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      const f = item.getAsFile();
      if (f) fromItems.push(f);
    }
  }
  return fromItems;
}

/**
 * Insert a block image or gallery cleanly without splitting paragraphs into stray
 * empty lines or adding random blank space around surrounding text.
 */
export function insertMediaNodeCleanly(
  editor: Editor,
  mediaNode: ProseMirrorNode,
  dropPos?: number
): boolean {
  return editor
    .chain()
    .focus()
    .command(({ tr, state }) => {
      const targetPos =
        typeof dropPos === "number"
          ? Math.max(0, Math.min(state.doc.content.size, dropPos))
          : state.selection.from;
      const $pos = state.doc.resolve(targetPos);

      if ($pos.depth === 1 && $pos.parent.type.name === "paragraph") {
        const paraStart = $pos.before(1);
        const paraEnd = $pos.after(1);
        const isEmpty = $pos.parent.content.size === 0;
        const atStart = $pos.parentOffset === 0;
        const atEnd = $pos.parentOffset === $pos.parent.content.size;

        if (isEmpty) {
          tr.replaceWith(paraStart, paraEnd, mediaNode);
          const afterPos = paraStart + mediaNode.nodeSize;
          if (afterPos >= tr.doc.content.size) {
            const p = state.schema.nodes.paragraph.create();
            tr.insert(afterPos, p);
            tr.setSelection(TextSelection.create(tr.doc, afterPos + 1));
          } else {
            tr.setSelection(TextSelection.near(tr.doc.resolve(afterPos)));
          }
          return true;
        }

        if (atEnd) {
          tr.insert(paraEnd, mediaNode);
          const afterPos = paraEnd + mediaNode.nodeSize;
          if (afterPos >= tr.doc.content.size) {
            const p = state.schema.nodes.paragraph.create();
            tr.insert(afterPos, p);
            tr.setSelection(TextSelection.create(tr.doc, afterPos + 1));
          } else {
            tr.setSelection(TextSelection.near(tr.doc.resolve(afterPos)));
          }
          return true;
        }

        if (atStart) {
          tr.insert(paraStart, mediaNode);
          const afterPos = paraStart + mediaNode.nodeSize;
          tr.setSelection(TextSelection.near(tr.doc.resolve(afterPos)));
          return true;
        }

        tr.split(targetPos);
        const insertAt = targetPos + 1;
        tr.insert(insertAt, mediaNode);
        tr.setSelection(TextSelection.near(tr.doc.resolve(insertAt + mediaNode.nodeSize)));
        return true;
      }

      const topAfter = $pos.depth >= 1 ? $pos.after(1) : targetPos;
      tr.insert(topAfter, mediaNode);
      const afterPos = topAfter + mediaNode.nodeSize;
      if (afterPos >= tr.doc.content.size) {
        const p = state.schema.nodes.paragraph.create();
        tr.insert(afterPos, p);
        tr.setSelection(TextSelection.create(tr.doc, afterPos + 1));
      } else {
        tr.setSelection(TextSelection.near(tr.doc.resolve(afterPos)));
      }
      return true;
    })
    .run();
}

/** Import one or more browser File objects into the local media store. */
export async function importNoteImageFiles(
  files: FileList | File[],
  onError?: (msg: string) => void
): Promise<ImportedNoteImage[]> {
  const imageFiles = Array.from(files).filter((f) => f.type.startsWith("image/"));
  if (imageFiles.length === 0) return [];

  const results: ImportedNoteImage[] = [];
  for (const file of imageFiles) {
    try {
      const { filename, base64 } = await prepareNoteImage(file);
      const imported = await importImageFromBytes(filename, base64);
      results.push({
        src: imported.media_url,
        alt: file.name ? cleanAltFromName(file.name) : "",
      });
    } catch (err) {
      onError?.(err instanceof Error ? err.message : String(err));
    }
  }
  return results;
}

/** Open the native multi-image file picker (with browser <input multiple> fallback). */
export async function pickAndImportNoteImages(
  onError?: (msg: string) => void
): Promise<ImportedNoteImage[]> {
  try {
    const paths = await pickImageFiles();
    if (paths.length === 0) return [];
    const results: ImportedNoteImage[] = [];
    for (const path of paths) {
      try {
        const imported = await importImageFromPath(path);
        results.push({
          src: imported.media_url,
          alt: cleanAltFromName(path),
        });
      } catch (err) {
        onError?.(typeof err === "string" ? err : err instanceof Error ? err.message : "Failed to import image");
      }
    }
    return results;
  } catch (err) {
    if (typeof err === "string") {
      onError?.(err);
      return [];
    }
    // Browser / preview fallback: open a hidden multi-file input.
    return new Promise((resolve) => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.multiple = true;
      input.onchange = async () => {
        const files = input.files;
        if (!files || files.length === 0) {
          resolve([]);
          return;
        }
        resolve(await importNoteImageFiles(files, onError));
      };
      input.click();
    });
  }
}

/** Collect every image (standalone + gallery items) in document order from a TipTap JSON/doc. */
export function collectNoteImagesFromDoc(doc: {
  descendants: (fn: (node: { type: { name: string }; attrs: Record<string, unknown> }) => void) => void;
}): LightboxImage[] {
  const list: LightboxImage[] = [];
  doc.descendants((node) => {
    if (node.type.name === "image") {
      const src = typeof node.attrs.src === "string" ? node.attrs.src : "";
      if (src) {
        list.push({
          src,
          alt: typeof node.attrs.alt === "string" ? node.attrs.alt : "",
          caption: typeof node.attrs.caption === "string" ? node.attrs.caption : "",
        });
      }
    } else if (node.type.name === "imageGallery") {
      const items = Array.isArray(node.attrs.items) ? node.attrs.items : [];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const src = typeof rec.src === "string" ? rec.src : "";
        if (src) {
          list.push({
            src,
            alt: typeof rec.alt === "string" ? rec.alt : "",
            caption: typeof rec.caption === "string" ? rec.caption : "",
          });
        }
      }
    }
  });
  return list;
}
