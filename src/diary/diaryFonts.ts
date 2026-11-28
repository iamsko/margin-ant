export const diaryFonts = {
  book: { name: "Book serif", family: 'Georgia, "Times New Roman", serif' },
  sans: { name: "Sans serif", family: '"Segoe UI", Arial, sans-serif' },
  mono: { name: "Typewriter", family: '"Courier New", Courier, monospace' },
  hand: { name: "Handwritten", family: '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive' },
  script: { name: "Cursive", family: '"Segoe Script", "Lucida Handwriting", cursive' },
  poster: { name: "Poster", family: '"Folio Anton", Impact, "Arial Narrow", sans-serif' },
} as const;

export type DiaryFont = keyof typeof diaryFonts;

export function pageFont(font?: DiaryFont) {
  return font && Object.prototype.hasOwnProperty.call(diaryFonts, font) ? diaryFonts[font] : diaryFonts.book;
}
