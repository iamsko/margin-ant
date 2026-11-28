// Preserve source offsets while scanning. A protected run cannot become a
// boundary in the middle of a word or yield a tag inside a code span or URL.
export function maskMarkdown(source: string, keepHighlightTags = false): string {
  let fence = "";
  const lines = source.split("\n").map(line => {
    const content = line.replace(/^(?:\s*>\s*)+/, "");
    const marker = /^ {0,3}(\x60{3,}|~{3,})(.*)$/.exec(content);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = "";
      return "\u0000".repeat(line.length);
    }
    if (marker) {
      fence = marker[1];
      return "\u0000".repeat(line.length);
    }
    return line;
  });
  const masked = lines.join("\n");
  const protect = /<!--[\s\S]*?(?:-->|$)|<[^>\n]+>|\[\[[^\]\n]*\]\]|(\x60+)(?!\x60)[\s\S]*?(?<!\x60)\1(?!\x60)|!\[(?:\\.|[^\]\n])*\]\((?:[^()\n]|\([^()\n]*\))*\)|\]\((?:[^()\n]|\([^()\n]*\))*\)|(?:https?:\/\/|www\.)[^\s<>]+/gi;
  return masked.replace(protect, hit =>
    keepHighlightTags && /^<\/?mark(?:\s|>)/i.test(hit) ? hit : "\u0000".repeat(hit.length));
}
