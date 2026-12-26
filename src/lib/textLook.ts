// The text look: fonts, sizes, thickness and colours for the words in notes. Two kinds:
//  - a TextLook applies to every note, one entry per part (text, headings, bold words...);
//  - a WordLook belongs to a few words and is saved inside the note.
// Pure logic, no screen code, so it can be tested. textLookStore.ts keeps it and puts it on the page.

export const PARTS = [
  { id: "text", name: "Text" },
  { id: "h1", name: "Big heading" },
  { id: "h2", name: "Heading" },
  { id: "h3", name: "Small heading" },
  { id: "bold", name: "Bold" },
  { id: "italic", name: "Italic" },
  { id: "link", name: "Link" },
  { id: "quote", name: "Quote" },
] as const;
export type PartId = (typeof PARTS)[number]["id"];

/** The first two ship with the app in every thickness (styles/text-look.css). The rest are on the computer, with fallbacks. */
export const FONTS = [
  { id: "clean", name: "Clean", css: '"Note Inter", "Inter", "Segoe UI", system-ui, sans-serif' },
  { id: "book", name: "Book", css: '"Note Newsreader", "Newsreader", Georgia, serif' },
  { id: "georgia", name: "Georgia", css: 'Georgia, "DejaVu Serif", serif' },
  { id: "classic", name: "Classic", css: '"Palatino Linotype", Palatino, "Book Antiqua", "URW Palladio L", serif' },
  { id: "wide", name: "Wide", css: 'Verdana, "DejaVu Sans", sans-serif' },
  { id: "friendly", name: "Friendly", css: '"Trebuchet MS", "Fira Sans", sans-serif' },
  { id: "typewriter", name: "Typewriter", css: '"Courier New", Courier, "Liberation Mono", monospace' },
  { id: "code", name: "Code", css: '"Cascadia Code", Consolas, "DejaVu Sans Mono", monospace' },
  { id: "hand", name: "Handwritten", css: '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive' },
  { id: "poster", name: "Poster", css: 'Impact, "Folio Anton", "Arial Narrow", sans-serif' },
] as const;
/** Poster letters come in one thickness and sit close together. Thickened by the computer, or squeezed like other headings, they run into each other. */
const POSTER_CARE = "font-synthesis-weight: none; letter-spacing: 0.02em";
export type FontId = (typeof FONTS)[number]["id"];

/** Named colours have one shade for light pages and one for dark pages (styles/text-look.css). */
export const COLOURS = [
  { id: "red", name: "Red" },
  { id: "orange", name: "Orange" },
  { id: "gold", name: "Gold" },
  { id: "green", name: "Green" },
  { id: "teal", name: "Teal" },
  { id: "blue", name: "Blue" },
  { id: "purple", name: "Purple" },
  { id: "pink", name: "Pink" },
  { id: "grey", name: "Grey" },
] as const;

export interface PartLook {
  font?: FontId;
  /** Pixels for the text; for every other part, how many times the size of the text. */
  size?: number;
  weight?: number;
  /** A named colour or #rrggbb. */
  colour?: string;
  italic?: boolean;
  underline?: boolean;
}
export interface TextLook {
  parts: Partial<Record<PartId, PartLook>>;
  /** Space between lines, as a multiple of the text size. */
  line?: number;
  /** Space between letters, in em. */
  letters?: number;
  /** Longest line, in letters. FULL_WIDTH fills the page. */
  width?: number;
}
export interface WordLook { colour?: string | null; size?: number | null; font?: string | null }

export const PLAIN_LOOK: TextLook = { parts: {} };
export const FULL_WIDTH = 120;
export const RANGES = { text: [11, 40], other: [0.6, 4], weight: [300, 900], line: [1.1, 2.6], letters: [-0.04, 0.2], width: [40, FULL_WIDTH] } as const;
export const DEFAULTS = { line: 1.74, letters: 0, width: 70 };

/** How each part looks in an untouched note (styles/timeless.css and workspace-polish.css). */
const ORIGINAL: Record<PartId, { font: FontId; size: number; weight: number; italic: boolean; underline: boolean }> = {
  text: { font: "clean", size: 15.5, weight: 400, italic: false, underline: false },
  h1: { font: "book", size: 2, weight: 500, italic: false, underline: false },
  h2: { font: "book", size: 1.48, weight: 500, italic: false, underline: false },
  h3: { font: "book", size: 1.18, weight: 600, italic: false, underline: false },
  bold: { font: "clean", size: 1, weight: 600, italic: false, underline: false },
  italic: { font: "clean", size: 1, weight: 400, italic: true, underline: false },
  link: { font: "clean", size: 1, weight: 400, italic: false, underline: true },
  quote: { font: "book", size: 1.08, weight: 400, italic: true, underline: false },
};

const isPart = (id: string): id is PartId => PARTS.some((p) => p.id === id);
const fontOf = (v: unknown): FontId | undefined => FONTS.find((f) => f.id === v)?.id;
export const fontCss = (id: unknown): string | undefined => FONTS.find((f) => f.id === id)?.css;
const within = (v: unknown, [min, max]: readonly [number, number]): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined;

/** A colour that is safe to put on the page, or undefined. */
export function colourOf(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  if (COLOURS.some((c) => c.id === v)) return v;
  return /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined;
}

/** Drops what is not set, so an untouched part leaves nothing behind. */
function tidy<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

function cleanPart(id: PartId, raw: unknown): PartLook {
  const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return tidy<PartLook>({
    font: fontOf(p.font),
    size: within(p.size, id === "text" ? RANGES.text : RANGES.other),
    weight: within(p.weight, RANGES.weight),
    colour: colourOf(p.colour),
    italic: typeof p.italic === "boolean" ? p.italic : undefined,
    underline: typeof p.underline === "boolean" ? p.underline : undefined,
  });
}

const FIRST_POSTER = '{"parts":{"h1":{"font":"poster","size":2.7},"h2":{"font":"poster","size":1.9},"h3":{"font":"poster","size":1.35},"bold":{"weight":800}}}';

function cleanLook(raw: unknown): TextLook {
  const saved = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const parts: TextLook["parts"] = {};
  for (const [id, value] of Object.entries((saved.parts as object) ?? {})) {
    if (!isPart(id)) continue;
    const part = cleanPart(id, value);
    if (Object.keys(part).length) parts[id] = part;
  }
  // The first Poster look also set small headings in poster letters, which were too heavy to read.
  if (JSON.stringify(saved) === FIRST_POSTER) return LOOKS.find((l) => l.id === "poster")!.look;
  return tidy<TextLook>({ parts, line: within(saved.line, RANGES.line), letters: within(saved.letters, RANGES.letters), width: within(saved.width, RANGES.width) });
}

export function parseLook(raw: string | null | undefined): TextLook {
  try { return cleanLook(JSON.parse(raw || "null")); } catch { return PLAIN_LOOK; }
}

export const isPlain = (look: TextLook) => JSON.stringify(cleanLook(look)) === JSON.stringify(PLAIN_LOOK);

/** The look with some choices of one part changed. `undefined` puts a choice back to the original. */
export const setPart = (look: TextLook, id: PartId, change: PartLook): TextLook =>
  cleanLook({ ...look, parts: { ...look.parts, [id]: { ...look.parts[id], ...change } } });

/** Everything about a part as it shows now. Headings and quotes take the font of the text unless they have their own. */
export function effectivePart(look: TextLook, id: PartId) {
  const own = look.parts[id] ?? {};
  const font = own.font ?? look.parts.text?.font ?? ORIGINAL[id].font;
  return { ...ORIGINAL[id], colour: undefined as string | undefined, ...own, font };
}

// ---- colours that stay readable ----

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const brightness = (hex: string) => {
  const [r, g, b] = channels(hex).map((c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function contrast(a: string, b: string): number {
  const [low, high] = [brightness(a), brightness(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

/** The colour itself if it reads on this paper; otherwise the nearest shade of it that does. */
export function readableOn(colour: string, paper: string, least = 3): string {
  const target = brightness(paper) > 0.2 ? 0 : 255;
  const from = channels(colour);
  for (let step = 0; step <= 20; step++) {
    const hex = "#" + from.map((c) => Math.round(c + ((target - c) * step) / 20).toString(16).padStart(2, "0")).join("");
    if (contrast(hex, paper) >= least) return hex;
  }
  return target ? "#ffffff" : "#000000";
}

/** The hardest papers to read on: the dimmest light theme (Vellum) and the palest dark one (Dusk). */
const LIGHT_PAPER = "#e2dbce", DARK_PAPER = "#231e29";
export function shades(colour: string): { light: string; dark: string } {
  if (!colour.startsWith("#")) return { light: `var(--tx-${colour})`, dark: `var(--tx-${colour})` };
  return { light: readableOn(colour, LIGHT_PAPER), dark: readableOn(colour, DARK_PAPER) };
}

// ---- the styles ----

const NOTE = "html .editor-pane .folio-prose .ProseMirror";
/** Bold, italic and links inside a heading keep the look of the heading. */
const WORDS = ":not(:is(h1, h2, h3) *)";
const WHERE: Record<PartId, string> = {
  text: NOTE, h1: `${NOTE} h1`, h2: `${NOTE} h2`, h3: `${NOTE} h3`, quote: `${NOTE} blockquote`,
  bold: `${NOTE} strong${WORDS}`, italic: `${NOTE} em${WORDS}`, link: `${NOTE} a${WORDS}`,
};
const round = (n: number) => Math.round(n * 1000) / 1000;

/** The style sheet for a look. An untouched look gives nothing at all. */
export function lookCss(look: TextLook): string {
  if (isPlain(look)) return "";
  const light: string[] = [], dark: string[] = [], rules: string[] = [];
  const rule = (where: string, lines: (string | false | undefined)[]) => {
    const body = lines.filter(Boolean);
    if (body.length) rules.push(`${where} { ${body.join("; ")} }`);
  };
  for (const { id } of PARTS) {
    const own = look.parts[id] ?? {};
    const show = effectivePart(look, id);
    const block = id === "text" || id === "quote" || id[0] === "h";
    if (own.colour) {
      const both = shades(own.colour);
      light.push(`--tl-${id}: ${both.light}`);
      dark.push(`--tl-${id}: ${both.dark}`);
    }
    // Headings and quotes name their own ink, so the colour of the text has to be passed on to them.
    const ink = own.colour ? id : block && look.parts.text?.colour ? "text" : "";
    rule(WHERE[id], [
      // Blocks always name the full font: it holds every thickness, not only the three the app's screens use.
      (block || own.font) && `font-family: ${fontCss(show.font)}`,
      (block || own.font) && show.font === "poster" && POSTER_CARE,
      own.size !== undefined && `font-size: ${round(own.size)}${id === "text" ? "px" : "em"}`,
      (own.weight !== undefined || id === "bold") && `font-weight: ${show.weight}`,
      ink && `color: var(--tl-${ink})`,
      own.italic !== undefined && `font-style: ${own.italic ? "italic" : "normal"}`,
      own.underline !== undefined && `text-decoration-line: ${own.underline ? "underline" : "none"}`,
      own.underline && "text-underline-offset: 0.18em",
      id === "text" && look.line !== undefined && `line-height: ${round(look.line)}`,
      id === "text" && look.letters !== undefined && `letter-spacing: ${round(look.letters)}em`,
    ]);
  }
  // Highlighted words keep the ink of the theme, which reads on every marker colour.
  if (look.parts.text?.colour) rule(`${NOTE} th`, ["color: var(--tl-text)"]);
  // Handwritten letters already fill the line, so a taller highlight would run into the next one.
  if (look.parts.text?.font === "hand") rule(`${NOTE} mark`, ["padding-block: 0"]);
  if (look.parts.text?.size !== undefined) rule(`${NOTE} table`, ["font-size: 0.9em"]);
  if (look.width !== undefined) rule("html .editor-pane .editor-document:not(.is-split)", [`max-width: ${look.width >= FULL_WIDTH ? "none" : `${Math.round(look.width)}ch`}`]);
  if (light.length) rules.unshift(`html { ${light.join("; ")} }`, `@media screen { html[data-scheme="dark"] { ${dark.join("; ")} } }`);
  return rules.join("\n");
}

// ---- a few words of their own ----

export const WORD_SIZES = [
  { name: "Small", size: 0.85 }, { name: "Normal", size: null }, { name: "Large", size: 1.25 }, { name: "Larger", size: 1.6 }, { name: "Huge", size: 2.2 },
] as const;

export function cleanWords(raw: { colour?: unknown; size?: unknown; font?: unknown }): WordLook {
  return tidy<WordLook>({ colour: colourOf(raw.colour), size: within(raw.size, [0.5, 4]), font: fontOf(raw.font) });
}

/** The attributes of the <font> tag these words are saved in, or null if they have no look of their own. */
export function wordAttributes(raw: { colour?: unknown; size?: unknown; font?: unknown }): Record<string, string> | null {
  const { colour, size, font } = cleanWords(raw);
  if (!colour && !size && !font) return null;
  return { "data-look": "", ...(colour && { color: colour }), ...(size && { "data-size": String(round(size)) }), ...(font && { "data-font": font }) };
}

export function wordStyle(raw: { colour?: unknown; size?: unknown; font?: unknown }): string {
  const { colour, size, font } = cleanWords(raw);
  const both = colour ? shades(colour) : null;
  return [both && `--tc-light: ${both.light}; --tc-dark: ${both.dark}`, size && `font-size: ${round(size)}em`, font && `font-family: ${fontCss(font)!.replace(/"/g, "'")}`, font === "poster" && POSTER_CARE]
    .filter(Boolean).join("; ");
}

// ---- ready-made looks ----

export const LOOKS: { id: string; name: string; look: TextLook }[] = [
  { id: "original", name: "Original", look: PLAIN_LOOK },
  { id: "novel", name: "Novel", look: { parts: { text: { font: "book", size: 18.5 }, bold: { weight: 700 } }, line: 1.66, width: 64 } },
  { id: "clear", name: "Big and clear", look: { parts: { text: { font: "wide", size: 19 }, h1: { size: 1.7, weight: 700 }, h2: { size: 1.35, weight: 700 }, h3: { size: 1.12, weight: 700 }, bold: { weight: 700 } }, line: 1.8, letters: 0.01 } },
  { id: "bright", name: "Colour coded", look: { parts: { h1: { colour: "orange" }, h2: { colour: "blue" }, h3: { colour: "teal" }, bold: { colour: "gold", weight: 700 }, italic: { colour: "purple" } } } },
  { id: "poster", name: "Poster", look: { parts: { h1: { font: "poster", size: 2.7 }, h2: { font: "poster", size: 1.9 }, h3: { font: "clean", size: 1.2, weight: 700 }, bold: { weight: 800 } } } },
  { id: "typewriter", name: "Typewriter", look: { parts: { text: { font: "typewriter", size: 16.5 }, h1: { size: 1.5, weight: 700 }, h2: { size: 1.25, weight: 700 }, h3: { size: 1.05, weight: 700, underline: true }, bold: { weight: 700 } }, line: 1.65 } },
];
