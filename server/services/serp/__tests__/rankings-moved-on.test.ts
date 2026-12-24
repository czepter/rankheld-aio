import { describe, expect, it } from "vitest";

import { summarizeRankings } from "#server/services/serp/trend";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";

const keyword = (change: number | null, measuredOn: string | null) =>
  ({
    position: 5,
    change,
    measuredOn,
    rankingUrl: null,
    positionUnknown: false,
    searchVolume: null,
  }) as TrackedKeywordDto;

describe("summarizeRankings movedOn", () => {
  it("spans the days of the improved and declined keywords only", () => {
    const summary = summarizeRankings([
      keyword(2, "2026-12-24"),
      keyword(-1, "2026-12-21"),
      keyword(0, "2026-12-01"),
      keyword(null, "2026-11-01"),
    ]);

    expect(summary).toMatchObject({ improved: 1, declined: 1 });
    expect(summary.movedOn).toEqual({ from: "2026-12-21", to: "2026-12-24" });
  });

  it("is null when nothing moved", () => {
    expect(
      summarizeRankings([keyword(0, "2026-12-24"), keyword(null, null)])
        .movedOn,
    ).toBeNull();
  });
});
