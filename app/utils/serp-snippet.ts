/**
 * Splits a snippet into plain and bold segments using DataForSEO's
 * `highlighted` terms — the same words Google bolds. Returns segments rather
 * than HTML so the template can render them without v-html.
 */
export function splitSnippetByHighlights(
  text: string,
  terms: readonly string[],
): { text: string; bold: boolean }[] {
  if (!text) return [];
  const usable = terms.filter((t) => t.trim().length > 0);
  if (usable.length === 0) return [{ text, bold: false }];

  // Longest first so "Hochzeitsfotograf" wins over "Hochzeit".
  const pattern = [...usable]
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");

  const segments: { text: string; bold: boolean }[] = [];
  const regex = new RegExp(`(${pattern})`, "gi");
  let lastIndex = 0;

  for (const match of text.matchAll(regex)) {
    const start = match.index!;
    if (start > lastIndex) {
      segments.push({ text: text.slice(lastIndex, start), bold: false });
    }
    segments.push({ text: match[0], bold: true });
    lastIndex = start + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), bold: false });
  }
  return segments;
}
