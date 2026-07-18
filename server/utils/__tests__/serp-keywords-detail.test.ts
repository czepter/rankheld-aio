import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { aggregateRankHistory } from "../serp-keywords";

const SERP_KEYWORDS_SOURCE = readFileSync(
  join(__dirname, "..", "serp-keywords.ts"),
  "utf-8",
);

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

describe("getTrackedKeywordDetail GSC overlay scoping (source regression guard)", () => {
  it("scopes the GSC overlay to the project's own properties on both the recent and prior queries (regression guard for cross-tenant leak)", () => {
    const scopingCall = "inArray(gscDailyQuery.projectGscPropertyId, propertyIds)";
    const occurrences = SERP_KEYWORDS_SOURCE.split(scopingCall).length - 1;

    expect(occurrences).toBe(2);
  });
});
