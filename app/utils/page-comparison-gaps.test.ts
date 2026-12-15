import { describe, expect, it } from "vitest";

import { GAP_FINDINGS } from "../../shared/utils/page-comparison-standing";
import de from "../../i18n/locales/de";
import { germanT } from "../test/locale-t";
import {
  formatGapValue,
  gapAnchor,
  gapTitleKey,
  isOwnBad,
  measureNoteText,
} from "./page-comparison-gaps";

const v = (key: string, value: Parameters<typeof formatGapValue>[1]) =>
  formatGapValue(key, value, germanT);

describe("gapTitleKey", () => {
  it("resolves every gap finding to an existing text", () => {
    for (const { key } of GAP_FINDINGS) {
      const text = germanT(gapTitleKey(key));
      expect(text, key).not.toMatch(/^pageComparison\./);
      expect(text.length, key).toBeGreaterThan(0);
    }
    expect(Object.keys(de.pageComparison.gaps.title)).toContain("lcp");
  });

  it("reuses the row label of its section", () => {
    expect(germanT(gapTitleKey("images"))).toBe("Bilder ohne Alt-Text");
    expect(germanT(gapTitleKey("wordCount"))).toBe("Wörter im Hauptinhalt");
    expect(germanT(gapTitleKey("authorDate"))).toBe("Autor und Datum");
  });
});

describe("gapAnchor", () => {
  it("maps areas to section ids", () => {
    expect(gapAnchor("content")).toBe("inhalt");
    expect(gapAnchor("search")).toBe("suchergebnis");
    expect(gapAnchor("headings")).toBe("ueberschriften");
    expect(gapAnchor("lighthouse")).toBe("lighthouse");
    expect(gapAnchor("trust")).toBe("vertrauen");
    expect(gapAnchor("links")).toBe("links");
  });
});

describe("formatGapValue", () => {
  it("formats numbers per key", () => {
    expect(v("lcp", 3.9)).toBe("3,9 s");
    expect(v("wordCount", 1840)).toBe("1.840");
    expect(v("sections", 21)).toBe("21");
    expect(v("tbt", 410)).toBe("410 ms");
    expect(v("cls", 0.04)).toBe("0,04");
    expect(v("ttfb", 600)).toBe("0,6 s");
    expect(v("keywordDensity", 0.007)).toBe("0,7 %");
    expect(v("quality", 83)).toBe("83");
  });

  it("formats the question count", () => {
    expect(v("paaHeadings", { matched: 0, total: 4 })).toBe("0 von 4");
  });

  it("maps the author and date cases", () => {
    expect(v("authorDate", "both")).toBe("beides");
    expect(v("authorDate", "author_only")).toBe("nur Autor");
    expect(v("authorDate", "date_only")).toBe("nur Datum");
    expect(v("authorDate", "none")).toBe("beides fehlt");
  });

  it("maps match levels and booleans", () => {
    expect(v("keywordInH1", "exact")).toBe("genau");
    expect(v("titleKeyword", "all_words")).toBe("alle Wörter");
    expect(v("urlKeyword", "partial")).toBe("teilweise");
    expect(v("urlKeyword", "none")).toBe("nein");
    expect(v("order", true)).toBe("ja");
    expect(v("about", false)).toBe("nein");
  });

  it("says keine for a missing description and counts characters otherwise", () => {
    expect(v("metaDescription", 0)).toBe("keine");
    expect(v("metaDescription", 148)).toBe("148 Zeichen");
    expect(v("titleLength", 42)).toBe("42 Zeichen");
  });

  it("prints a dash for no value", () => {
    expect(v("lcp", null)).toBe("–");
    expect(v("lcp", undefined)).toBe("–");
  });
});

describe("measureNoteText and isOwnBad", () => {
  it("joins the rivals' values", () => {
    expect(
      measureNoteText(
        { key: "wordCount", values: [420, 1840, 1260] },
        germanT,
      ),
    ).toBe("Wörter im Hauptinhalt: 420 gegen 1.840 und 1.260");
  });

  it("reads the flag the server set, without re-sorting anything", () => {
    expect(isOwnBad({ ownWorseThanBoth: true })).toBe(true);
    expect(isOwnBad({ ownWorseThanBoth: false })).toBe(false);
  });
});
