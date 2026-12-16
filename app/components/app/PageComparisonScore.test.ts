import { describe, expect, it } from "vitest";

import {
  comparisonOf,
  pageOf,
  scoreOf,
} from "../../test/page-comparison-fixture";
import { renderPart } from "../../test/page-comparison-render";

const cmp = comparisonOf(
  [
    pageOf(0, { score: scoreOf({ content: 9, search: 10 }) }),
    pageOf(1, { score: scoreOf({ content: 26, search: 13 }) }),
    pageOf(2, { score: scoreOf({ content: 21, search: 11 }) }),
  ],
  { standings: { "score.content": "behind_both" } },
);

describe("PageComparisonScore", () => {
  it("draws one bar row per area with its maximum", async () => {
    const html = await renderPart("PageComparisonScore", { cmp });
    expect(html).toContain('id="score"');
    expect(html).toContain("bis 30 Punkte");
    expect(html).toContain("bis 10 Punkte");
    expect(html).toContain('data-pct="30"');
    expect(html).toContain("meter orange");
    expect(html).toContain("meter grey");
  });

  it("reddens the own number when behind both", async () => {
    const html = await renderPart("PageComparisonScore", { cmp });
    expect(html).toContain("text-red");
  });

  it("dashes an area that was not measured", async () => {
    const html = await renderPart("PageComparisonScore", { cmp });
    /* headings has no points for anyone */
    expect(html.match(/text-fg-3/g)!.length).toBeGreaterThanOrEqual(3);
  });
});
