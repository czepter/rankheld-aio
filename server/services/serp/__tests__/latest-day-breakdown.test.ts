import { describe, expect, it } from "vitest";
import { summarizeLatestDayRankings } from "#server/services/serp/trend";
import { withStoredOwn } from "#server/test/own-position-rows";

const row = (
  serpKeywordId: number,
  ownRank: number | null,
  features: string[] = [],
) => ({
  serpKeywordId,
  features,
  items: Array.from({ length: ownRank ?? 3 }, (_, index) => ({
    rank: index + 1,
    url:
      ownRank !== null && index + 1 === ownRank
        ? "https://rankheld.com/x"
        : `https://other-${index}.de/y`,
    domain:
      ownRank !== null && index + 1 === ownRank
        ? "rankheld.com"
        : `other-${index}.de`,
    title: "t",
  })),
});

const summarize = (
  rows: ReturnType<typeof row>[],
  serpKeywordIds: number[] = rows.map((r) => r.serpKeywordId),
) =>
  summarizeLatestDayRankings({
    rows: withStoredOwn(rows, "rankheld.com"),
    serpKeywordIds,
  });

describe("summarizeLatestDayRankings", () => {
  it("puts each ranked keyword in exactly one bucket", () => {
    const { rankBuckets } = summarize([
      row(1, 1),
      row(2, 3),
      row(3, 7),
      row(4, 15),
      row(5, 40),
      row(6, 88),
    ]);

    expect(rankBuckets).toEqual({
      top1: 1,
      top2to3: 1,
      top4to10: 1,
      top11to20: 1,
      top21to50: 1,
      top51to100: 1,
      unranked: 0,
    });
  });

  it("counts a keyword with no row that day as unranked, not as missing", () => {
    // 3 tracked, only 1 measured — the buckets must still total 3.
    const { rankBuckets } = summarize([row(1, 4)], [1, 2, 3]);
    const total = Object.values(rankBuckets).reduce((a, b) => a + b, 0);

    expect(rankBuckets.unranked).toBe(2);
    expect(total).toBe(3);
  });

  it("counts a measured keyword whose domain is absent as unranked", () => {
    const { rankBuckets } = summarize([row(1, null)]);

    expect(rankBuckets.unranked).toBe(1);
    expect(rankBuckets.top4to10).toBe(0);
  });

  it("tallies each feature once per keyword even when repeated", () => {
    const { featureCounts } = summarize([
      row(1, 2, ["ai_overview", "people_also_ask", "ai_overview"]),
      row(2, 5, ["ai_overview"]),
      row(3, 9, []),
    ]);

    expect(featureCounts.ai_overview).toBe(2);
    expect(featureCounts.people_also_ask).toBe(1);
    expect(featureCounts.local_pack).toBeUndefined();
  });
});
