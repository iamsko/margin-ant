/** How a note's title looks. Colours are names, so each theme can show a readable shade. */
export interface TitleStyle {
  colour: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

export const TITLE_COLOURS = [
  { id: "red", name: "Red" },
  { id: "orange", name: "Orange" },
  { id: "green", name: "Green" },
  { id: "blue", name: "Blue" },
  { id: "purple", name: "Purple" },
  { id: "grey", name: "Grey" },
] as const;

export const PLAIN_TITLE: TitleStyle = { colour: "", bold: false, italic: false, underline: false };

export function parseTitleStyle(raw: string | null | undefined): TitleStyle {
  try {
    const saved = JSON.parse(raw || "null") as Partial<Record<keyof TitleStyle, unknown>> | null;
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return PLAIN_TITLE;
    return {
      colour: TITLE_COLOURS.some((colour) => colour.id === saved.colour) ? String(saved.colour) : "",
      bold: saved.bold === true,
      italic: saved.italic === true,
      underline: saved.underline === true,
    };
  } catch {
    return PLAIN_TITLE;
  }
}

/** The text to store. A plain title stores nothing. */
export function serializeTitleStyle(style: TitleStyle): string {
  const plain = !style.colour && !style.bold && !style.italic && !style.underline;
  return plain ? "" : JSON.stringify(style);
}
