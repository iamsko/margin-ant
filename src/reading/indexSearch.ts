function fold(text: string) {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase();
}

export function indexWords(query: string) {
  return fold(query).split(/\s+/).filter(Boolean);
}

export function matchesIndex(words: string[], text: string) {
  if (!words.length) return true;
  const normalized = fold(text);
  return words.every(word => normalized.includes(word));
}
