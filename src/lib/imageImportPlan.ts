// Pure decisions for importing a note picture: when to shrink, what size and format to
// produce, and the friendly messages shown when a file is refused. No DOM here so it
// can be tested in node.

/** Hard cap on what may be stored, after any shrinking. Matches media.rs. */
export const MAX_IMPORT_BYTES = 15 * 1024 * 1024;
/** Files above this are shrunk/re-encoded even if their dimensions are modest. */
export const RESIZE_ABOVE_BYTES = 2.5 * 1024 * 1024;
/** Longest side, in pixels, a stored photo keeps. */
export const MAX_LONG_SIDE = 2560;
/** Files above this are refused before decoding, to avoid huge memory spikes. */
export const MAX_SOURCE_BYTES = 200 * 1024 * 1024;
export const JPEG_QUALITY = 0.86;

/** Types the vault stores and the app can show as-is. */
const PASSTHROUGH_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
  "image/avif",
  "image/svg+xml",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);
/** Never re-encoded: GIF would lose its animation, SVG is vector. */
const KEEP_AS_IS_TYPES = new Set(["image/gif", "image/svg+xml"]);

export type OutputType = "image/png" | "image/jpeg";

export type FirstStep =
  | { kind: "reject"; message: string }
  | { kind: "keep" }
  | { kind: "decode" };

function megabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

function label(name: string): string {
  const base = name.replace(/^.*[\\/]/, "").trim();
  return base ? `"${base}"` : "That picture";
}

export function tooLargeMessage(name: string, bytes: number): string {
  return `${label(name)} is too large to add (${megabytes(bytes)}). Pictures can be up to ${megabytes(MAX_IMPORT_BYTES)}.`;
}

export function notImageMessage(name: string): string {
  return `${label(name)} is not a picture. Use PNG, JPG, GIF, WebP, BMP, AVIF or SVG.`;
}

export function unreadableMessage(name: string): string {
  return `${label(name)} could not be read as a picture. Try saving it as PNG or JPG first.`;
}

/** Decide what to do before decoding, using only the type and byte size. */
export function firstStep(type: string, bytes: number, name = ""): FirstStep {
  const t = type.toLowerCase();
  if (!t.startsWith("image/")) return { kind: "reject", message: notImageMessage(name) };
  if (KEEP_AS_IS_TYPES.has(t)) {
    return bytes > MAX_IMPORT_BYTES
      ? { kind: "reject", message: tooLargeMessage(name, bytes) }
      : { kind: "keep" };
  }
  if (bytes > MAX_SOURCE_BYTES) return { kind: "reject", message: tooLargeMessage(name, bytes) };
  // Decode to learn the dimensions; needsReencode then decides whether to shrink.
  return { kind: "decode" };
}

/** Whether a decoded picture must be re-encoded before storing. */
export function needsReencode(type: string, bytes: number, width: number, height: number): boolean {
  const t = type.toLowerCase();
  if (KEEP_AS_IS_TYPES.has(t)) return false;
  if (!PASSTHROUGH_TYPES.has(t)) return true;
  return bytes > RESIZE_ABOVE_BYTES || Math.max(width, height) > MAX_LONG_SIDE;
}

/** Scale so the longer side is at most `maxSide`, keeping the aspect ratio. Never upscales. */
export function targetSize(
  width: number,
  height: number,
  maxSide = MAX_LONG_SIDE
): { width: number; height: number } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const longest = Math.max(w, h);
  if (longest <= maxSide) return { width: w, height: h };
  const scale = maxSide / longest;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

/**
 * Output formats to try, in order. JPEG sources stay JPEG; transparent pictures stay PNG;
 * other opaque pictures try PNG first (keeps screenshots and graphics crisp) and fall
 * back to JPEG when the PNG is still photo-sized.
 */
export function outputCandidates(sourceType: string, hasAlpha: boolean): OutputType[] {
  const t = sourceType.toLowerCase();
  if (t === "image/jpeg") return ["image/jpeg"];
  if (hasAlpha) return ["image/png"];
  return ["image/png", "image/jpeg"];
}

/** Whether an encoded candidate is good enough to stop trying further formats. */
export function acceptCandidate(bytes: number, isLast: boolean): boolean {
  return isLast || bytes <= RESIZE_ABOVE_BYTES;
}

/** Whether the source format can carry transparency (and so needs an alpha check). */
export function mayHaveAlpha(type: string): boolean {
  return type.toLowerCase() !== "image/jpeg";
}

/** File name to send to the backend, with the extension matching the stored format. */
export function outputFileName(name: string, type: string): string {
  const ext = extensionFor(type);
  const base = name.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "").trim() || "pasted-image";
  return `${base}.${ext}`;
}

export function extensionFor(type: string): string {
  switch (type.toLowerCase()) {
    case "image/jpeg":
      return "jpg";
    case "image/svg+xml":
      return "svg";
    case "image/x-icon":
    case "image/vnd.microsoft.icon":
      return "ico";
    default: {
      const sub = type.toLowerCase().split("/")[1] ?? "";
      return /^[a-z0-9]+$/.test(sub) ? sub : "png";
    }
  }
}
