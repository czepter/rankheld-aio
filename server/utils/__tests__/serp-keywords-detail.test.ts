import { describe, expect, it } from "vitest";
// Repointed (sub-project 5, workers-onto-service-layer): serp-keywords.ts is
// retired — aggregateRankHistory moved unchanged to
// server/services/serp/ranking-shapes.ts as part of sub-project 4.
import { aggregateRankHistory } from "../../services/serp/ranking-shapes";

// The former "getTrackedKeywordDetail GSC overlay scoping (source regression
// guard)" describe block below this comment was a source-grep asserting two
// literal occurrences of `inArray(gscDailyQuery.projectGscPropertyId,
// propertyIds)` inside serp-keywords.ts's getTrackedKeywordDetail function
// body. Sub-project 4 already moved that function to
// server/services/serp/detail.ts, which now calls
// `gscDailyQueryRepo.queryDetailTrendRows` (server/repositories/
// gsc-daily-query.repo.ts) once per overlay (recent, prior) instead of
// inlining the scoped query twice — the guard's target shape no longer
// exists, so the source-grep can't be mechanically repointed at the
// repository (that file has 18 similarly-scoped `inArray(...projectGscPropertyId,
// propertyIds)` calls across unrelated functions; the "2 identical calls in
// one function body" heuristic doesn't apply once the scoping only happens
// once per call and gets reused). This is a pre-existing gap surfaced by
// serp-keywords.ts's retirement, not introduced by this rewire — flagging
// here rather than fabricating a guard that might not actually catch the
// regression it's named for. A fresh guard belongs in
// server/services/serp/__tests__ or server/repositories/__tests__ against
// getTrackedKeywordDetail/queryDetailTrendRows directly.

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
});
