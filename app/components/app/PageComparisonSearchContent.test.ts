import { describe, expect, it } from "vitest";

import { comparisonOf, pageOf } from "../../test/page-comparison-fixture";
import { renderPart } from "../../test/page-comparison-render";

const cmp = comparisonOf([
  pageOf(0, {
    signals: {
      content: { mainWordCount: 420 },
      search: { title: "Mein Title", titleLength: 10 },
    },
  }),
  pageOf(1, { signals: { content: { mainWordCount: 1840 } } }),
]);

describe("PageComparisonSearch", () => {
  it("renders the search rows with the title length", async () => {
    const html = await renderPart("PageComparisonSearch", { cmp });
    expect(html).toContain('id="suchergebnis"');
    expect(html).toContain("Keyword im Title");
    expect(html).toContain("Mein Title");
    expect(html).toContain("10 Zeichen");
  });
});

describe("PageComparisonContent", () => {
  it("renders the content rows for two columns", async () => {
    const html = await renderPart("PageComparisonContent", { cmp });
    expect(html).toContain('id="inhalt"');
    expect(html).toContain("1.840");
    expect(html).toContain("Bilder ohne Alt-Text");
    expect(html).toContain(
      "md:grid-cols-[minmax(0,1.1fr)_repeat(2,minmax(0,1fr))]",
    );
  });
});
