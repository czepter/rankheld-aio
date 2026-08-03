import { describe, expect, it } from "vitest";
// Repointed (sub-project 5, workers-onto-service-layer): serp-keywords.ts is
// retired — aggregateRankHistory moved unchanged to
// server/services/serp/ranking-shapes.ts as part of sub-project 4.
import { aggregateRankHistory } from "../../services/serp/ranking-shapes";

// The former "getTrackedKeywordDetail GSC overlay scoping (source regression
// guard)" describe block that used to sit here was a source-grep asserting
// two literal `inArray(gscDailyQuery.projectGscPropertyId, propertyIds)`
// occurrences inside serp-keywords.ts's getTrackedKeywordDetail body. That
// shape stopped existing when sub-project 4 moved the function to
// server/services/serp/detail.ts and replaced the inlined pair with two
// `gscDailyQueryRepo.queryDetailTrendRows` calls, and the repository it would
// have been repointed at holds eighteen structurally identical
// `inArray(...projectGscPropertyId, propertyIds)` calls in unrelated
// functions — so a mechanical repoint would have matched one of those and
// passed regardless of the regression it was named for. It was dropped and
// flagged rather than faked.
//
// It has since been replaced, not repointed:
// server/services/serp/__tests__/detail-gsc-overlay-scoping.test.ts. The new
// guard runs the real service against mocked repositories and asserts on the
// property ids it actually passes, and was watched failing against three
// separate perturbations before it was kept.

describe("aggregateRankHistory", () => {
  it("computes best/worst/avg/current/change from ranked days, ignoring unranked days", () => {
    const rows = [
      { date: "2026-07-16", rank: 6 },
      { date: "2026-07-17", rank: null },
      { date: "2026-07-18", rank: 4 },
    ];
    const result = aggregateRankHistory(rows);
    expect(result.bestPosition).toBe(4);
    expect(result.worstPosition).toBe(6);
    expect(result.avgPosition).toBe(5);
    expect(result.current).toBe(4);
    expect(result.change).toBe(2); // 6 -> 4 is an improvement of +2
  });

  it("returns nulls when no day has a rank yet", () => {
    const result = aggregateRankHistory([{ date: "2026-07-18", rank: null }]);
    expect(result.bestPosition).toBeNull();
    expect(result.worstPosition).toBeNull();
    expect(result.avgPosition).toBeNull();
    expect(result.current).toBeNull();
    expect(result.change).toBeNull();
  });

  describe("aggregateRankHistory best/worst dates", () => {
    it("reports the date each extreme occurred", () => {
      const result = aggregateRankHistory([
        { date: "2026-07-01", rank: 12 },
        { date: "2026-07-02", rank: 3 },
        { date: "2026-07-03", rank: 41 },
        { date: "2026-07-04", rank: 9 },
      ]);

      expect(result.bestPosition).toBe(3);
      expect(result.bestPositionDate).toBe("2026-07-02");
      expect(result.worstPosition).toBe(41);
      expect(result.worstPositionDate).toBe("2026-07-03");
    });

    it("returns the earliest date when an extreme repeats", () => {
      const result = aggregateRankHistory([
        { date: "2026-07-02", rank: 5 },
        { date: "2026-07-01", rank: 5 },
        { date: "2026-07-03", rank: 20 },
      ]);

      expect(result.bestPositionDate).toBe("2026-07-01");
    });

    it("returns null dates when nothing ranked", () => {
      const result = aggregateRankHistory([
        { date: "2026-07-01", rank: null },
      ]);

      expect(result.bestPositionDate).toBeNull();
      expect(result.worstPositionDate).toBeNull();
    });
  });
});
