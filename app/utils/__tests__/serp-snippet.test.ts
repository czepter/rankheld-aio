import { describe, expect, it } from "vitest";
import { splitSnippetByHighlights } from "~/utils/serp-snippet";

describe("splitSnippetByHighlights", () => {
  it("marks highlighted terms as bold segments", () => {
    expect(
      splitSnippetByHighlights("Hochzeitsfotograf in Jena", ["Jena"]),
    ).toEqual([
      { text: "Hochzeitsfotograf in ", bold: false },
      { text: "Jena", bold: true },
    ]);
  });

  it("matches case-insensitively but preserves the original casing", () => {
    expect(splitSnippetByHighlights("Jena und jena", ["JENA"])).toEqual([
      { text: "Jena", bold: true },
      { text: " und ", bold: false },
      { text: "jena", bold: true },
    ]);
  });

  it("treats regex metacharacters in a term literally", () => {
    expect(splitSnippetByHighlights("Preis (ab 500€)", ["(ab 500€)"])).toEqual([
      { text: "Preis ", bold: false },
      { text: "(ab 500€)", bold: true },
    ]);
  });

  it("returns one plain segment when there are no terms", () => {
    expect(splitSnippetByHighlights("Text", [])).toEqual([
      { text: "Text", bold: false },
    ]);
  });

  it("returns an empty array for empty text", () => {
    expect(splitSnippetByHighlights("", ["Jena"])).toEqual([]);
  });
});
