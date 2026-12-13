// How a space is drawn in the library: as a paper folder with its cover on the front, or as a plain square.
// Kept apart from the space itself, in a small store of its own, keyed by the space's id.

export type FolderShape = "folder" | "square";
export type FolderTab = "match" | "ink" | "stone" | "linen" | "clay" | "rust" | "mustard" | "olive" | "sage" | "sea" | "navy" | "plum";

export interface FolderLook {
  shape: FolderShape;
  /** The colour of the back and its tab. "match" takes it from the cover. */
  tab: FolderTab;
  /** A sheet of paper showing above the front. */
  paper: boolean;
  /** The space's name on a small label stuck to the front. */
  label: boolean;
}

export const DEFAULT_LOOK: FolderLook = { shape: "folder", tab: "match", paper: true, label: false };

/** Colours taken from real stationery: card stock, kraft, cloth binders. */
export const TAB_COLORS: Record<Exclude<FolderTab, "match">, string> = {
  ink: "#2b2a28",
  stone: "#8c8a84",
  linen: "#d9cfbd",
  clay: "#c98d6a",
  rust: "#a4472d",
  mustard: "#d1a23c",
  olive: "#7d7f3f",
  sage: "#a3b59a",
  sea: "#4f8a93",
  navy: "#283d66",
  plum: "#6d3b5c",
};

export const TAB_NAMES: Record<FolderTab, string> = {
  match: "Match the picture",
  ink: "Ink",
  stone: "Stone",
  linen: "Linen",
  clay: "Clay",
  rust: "Rust",
  mustard: "Mustard",
  olive: "Olive",
  sage: "Sage",
  sea: "Sea",
  navy: "Navy",
  plum: "Plum",
};

const TABS = new Set<string>(["match", ...Object.keys(TAB_COLORS)]);
const record = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export function cleanLook(value: unknown): FolderLook {
  const raw = record(value) ? value : {};
  return {
    shape: raw.shape === "square" ? "square" : "folder",
    tab: typeof raw.tab === "string" && TABS.has(raw.tab) ? (raw.tab as FolderTab) : DEFAULT_LOOK.tab,
    paper: typeof raw.paper === "boolean" ? raw.paper : DEFAULT_LOOK.paper,
    label: typeof raw.label === "boolean" ? raw.label : DEFAULT_LOOK.label,
  };
}

export const sameLook = (a: FolderLook, b: FolderLook) =>
  a.shape === b.shape && a.tab === b.tab && a.paper === b.paper && a.label === b.label;

export type FolderLooks = Record<string, FolderLook>;

export function parseLooks(text: string | null | undefined): FolderLooks {
  if (!text) return {};
  try {
    const raw: unknown = JSON.parse(text);
    if (!record(raw)) return {};
    const looks: FolderLooks = {};
    for (const [id, look] of Object.entries(raw)) if (record(look)) looks[id] = cleanLook(look);
    return looks;
  } catch {
    return {};
  }
}

export const serializeLooks = (looks: FolderLooks) => JSON.stringify(looks);

/** The looks with one space changed. The default look is not stored. */
export function withLook(looks: FolderLooks, id: string, look: FolderLook): FolderLooks {
  const next = { ...looks };
  if (sameLook(cleanLook(look), DEFAULT_LOOK)) delete next[id];
  else next[id] = cleanLook(look);
  return next;
}
