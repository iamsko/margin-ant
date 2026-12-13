// Notes copied from Obsidian, and from text editors, arrive on the clipboard as plain Markdown.
// This decides when to turn such a paste into formatted text.
import { markdownToHtml } from "./markdown.ts";

export interface PastedClipboard {
  /** The clipboard's plain text. */
  text: string;
  /** Formatted text, present when copying from web pages and word processors. */
  html?: string;
  /** What VS Code and editors like it add about the copied code. */
  codeEditor?: string;
}

// Signs that only a Markdown note is likely to carry.
const BLOCK_SIGNS = [
  /^#{1,6} +\S/m, // heading
  /^ {0,3}>/m, // quote or callout
  /^ *(```|~~~)/m, // fenced code
  /^ *[-*+] +\[[ xX]\] /m, // checklist
  /^ *\|? *:?-{3,}:? *\|[-:| ]*$/m, // table
];
const INLINE_SIGNS = [
  /\*\*(?=[^\s*])[^*\n]*?[^\s*]\*\*/, // bold
  /(?<![\w*])\*(?=[^\s*])[^*\n]*?[^\s*]\*(?![\w*])/, // italic
  /==(?=[^\s=])[^=\n]*?[^\s=]==/, // highlight
  /~~(?=\S)[^~\n]*?\S~~/, // crossed out
  /`[^`\n]+`/, // code
  /<span\b[^>]*\sdata-private(?=[\s=>\/])[^>]*>[\s\S]*?<\/span>/i, // private text
  /\[\[[^[\]\n]+\]\]/, // note link
  /\[[^[\]\n]+\]\((?:https?|mailto):[^)\s]+\)/, // web link
];
const LIST_LINE = /^ *(?:[-*+]|\d+[.)]) +\S/gm;
const CODE_LINE = /^(?:#!\/|\s*(?:import |from \S+ import |#include |def \w+\(|function \w|const \w+ =|let \w+ =|public |private ))|[;{}]\s*$/gm;
const PROPERTIES = /^---\n((?:[\w-]+:.*\n|[ \t]+.*\n|- .*\n)+)---(?:\n|$)/;

function looksLikeMarkdown(text: string): boolean {
  const fenced = /^ *(```|~~~)/m.test(text);
  if (!fenced && (text.startsWith("#!/") || (text.match(CODE_LINE)?.length ?? 0) >= 2)) return false;
  return (
    PROPERTIES.test(text) ||
    BLOCK_SIGNS.some((sign) => sign.test(text)) ||
    INLINE_SIGNS.some((sign) => sign.test(text)) ||
    (text.match(LIST_LINE)?.length ?? 0) >= 2
  );
}

function isMarkdownFromCodeEditor(raw: string): boolean {
  try {
    return ["markdown", "plaintext"].includes(JSON.parse(raw).mode);
  } catch {
    return false;
  }
}

/** The formatted text to insert when the clipboard holds Markdown; null leaves the paste to the editor. */
export function markdownPasteHtml({ text, html, codeEditor }: PastedClipboard): string | null {
  // Code editors send coloured markup beside the text, so only their file type says what it is.
  if (codeEditor ? !isMarkdownFromCodeEditor(codeEditor) : Boolean(html)) return null;
  let markdown = text.replace(/\r\n?/g, "\n");
  if (!markdown.trim() || !looksLikeMarkdown(markdown)) return null;
  // Obsidian keeps a note's properties between two "---" lines. Show them as they are written.
  markdown = markdown.replace(PROPERTIES, (_, properties: string) => "```yaml\n" + properties + "```\n");
  return markdownToHtml(markdown, { keepLineBreaks: true });
}
