import { describe, expect, it } from "vitest";

import { comparisonOf, pageOf } from "../../test/page-comparison-fixture";
import { renderPart } from "../../test/page-comparison-render";

const outline = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    level: (i === 0 ? 1 : 2) as 1 | 2,
    text: i === 0 ? "Hochzeitsfotografie in Jena" : `Abschnitt ${i}`,
  }));

const cmpOf = (
  n: number,
  missing: { text: string; rivalSlots: (1 | 2)[] }[] = [],
  pages = 3,
) =>
  comparisonOf(
    [
      pageOf(0, {
        signals: { headings: { h1: 1, h2: 3, h3: 0, outline: outline(n) } },
      }),
      pageOf(1, {
        signals: { headings: { h1: 1, h2: 9, h3: 4, outline: outline(2) } },
      }),
      ...(pages === 3 ? [pageOf(2, { signals: null })] : []),
    ],
    { missingSections: missing },
  );

const render = (cmp: ReturnType<typeof cmpOf>) =>
  renderPart("PageComparisonHeadings", { cmp });
/* The text a reader sees: no comments, no tags, one space. */
const plain = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("PageComparisonHeadings", () => {
  it("draws the H1 to H3 rows and the section id", async () => {
    const html = await render(cmpOf(3));
    expect(html).toContain('id="ueberschriften"');
    expect(html).toContain("H2 ");
    expect(html).toContain("H3 ");
  });

  it("shows ten entries and counts the rest", async () => {
    const text = plain(await render(cmpOf(15)));
    expect(text).toContain("Abschnitt 9");
    expect(text).not.toContain("Abschnitt 10");
    expect(text).toContain("+ 5 weitere");
  });

  it("marks the words of the keyword", async () => {
    const html = await render(cmpOf(2));
    expect(html).toMatch(/<mark[^>]*>Jena<\/mark>/);
    expect(html).not.toMatch(/<mark[^>]*>Abschnitt/);
  });

  it("dashes the outline of a page that was not read", async () => {
    const html = await render(cmpOf(2));
    expect(html).toContain("text-fg-3");
  });

  it("lists sections both rivals have that you lack", async () => {
    const html = await render(
      cmpOf(2, [
        { text: "Ablauf", rivalSlots: [1, 2] },
        { text: "Locations", rivalSlots: [1, 2] },
      ]),
    );
    expect(html).toContain("Abschnitte bei beiden, bei dir nicht");
    expect(html).toContain("Ablauf</em>");
    expect(html).toContain("Locations</em>");
  });

  it("uses the one-rival label when an entry has one slot", async () => {
    const html = await render(cmpOf(2, [{ text: "Ablauf", rivalSlots: [1] }]));
    expect(html).toContain("Abschnitte beim Wettbewerber, bei dir nicht");
    const two = await render(
      cmpOf(2, [{ text: "Ablauf", rivalSlots: [1] }], 2),
    );
    expect(two).toContain("Abschnitte beim Wettbewerber, bei dir nicht");
  });

  it("hides the missing line when nothing is missing", async () => {
    const html = await render(cmpOf(2));
    expect(html).not.toContain("bei dir nicht");
  });
});
