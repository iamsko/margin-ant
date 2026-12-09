// Highlights look like a textbook marker: a soft pastel bar behind the lower part of the line, with the text left in the
// theme's own ink. The colour a note stores is the pastel; how it is painted (solid on a light page, a soft wash on a
// dark one) is decided by styles/highlight.css, so the words stay readable in every theme.

/** Written in a note as plain ==text==, so it must not change. */
export const DEFAULT_HIGHLIGHT = "#FEF08A";

export const HIGHLIGHT_SWATCHES = [
  { name: "Yellow", color: DEFAULT_HIGHLIGHT },
  { name: "Green", color: "#BBF7D0" },
  { name: "Blue", color: "#BFDBFE" },
  { name: "Pink", color: "#FBCFE8" },
  { name: "Orange", color: "#FED7AA" },
  { name: "Purple", color: "#DDD6FE" },
  { name: "Aqua", color: "#A5F3FC" },
  { name: "Red", color: "#FECACA" },
  { name: "Grey", color: "#E5E7EB" },
] as const;

const DARK_INK = "#1d1c19";
const LIGHT_INK = "#ffffff";
const SAFE_COLOUR = /^(#[0-9a-f]{3}([0-9a-f]{3})?|[a-z]+|rgba?\([\d\s.,%]+\))$/i;

/** Red, green and blue (0 to 255) of a hex or rgb() colour. */
function channels(colour: string): number[] | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(colour)?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
    return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16));
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(colour);
  return rgb ? rgb.slice(1, 4).map(Number) : null;
}

/** Dark or light text, whichever reads better on this highlight colour. */
export function readableInk(colour: string): string {
  const parts = channels(colour);
  if (!parts) return DARK_INK;
  const [r, g, b] = parts.map((part) => {
    const value = part / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Above this brightness, near-black text has more contrast than white text.
  return light > 0.2 ? DARK_INK : LIGHT_INK;
}

/**
 * Inline style for a highlight: only the colour, as a custom property. The paint itself lives in styles/highlight.css.
 * A strong custom colour on a light page also names white text for itself.
 */
export function highlightStyle(colour: string): string {
  const safe = SAFE_COLOUR.test(colour) ? colour : DEFAULT_HIGHLIGHT;
  return readableInk(safe) === LIGHT_INK ? `--hl: ${safe}; --hl-ink-light: ${LIGHT_INK}` : `--hl: ${safe}`;
}
