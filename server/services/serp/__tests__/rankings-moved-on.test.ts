import { describe, expect, it } from "vitest";

import { summarizeRankings } from "#server/services/serp/trend";
import type { TrackedKeywordDto } from "~~/shared/types/serp-rankings";
import {
  SCENARIO_EXPECTED,
  SCENARIO_KEYWORDS,
  scenarioMovement,
} from "~~/shared/utils/__fixtures__/rank-movement-scenario";

const keyword = (
  change: number | null,
  measuredOn: string | null,
  extra: Partial<TrackedKeywordDto> = {},
) =>
  ({
    position: 5,
    change,
    movement: change ? { kind: "moved", from: 5 + change, to: 5 } : null,
    active: true,
    pending: false,
    measuredOn,
    rankingUrl: null,
    positionUnknown: false,
    searchVolume: null,
    ...extra,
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

describe("summarizeRankings moved keywords (RANKH-148)", () => {
  it("counts keywords that left or entered a complete list, as the winners and losers list them", () => {
    const summary = summarizeRankings(
      SCENARIO_KEYWORDS.map((entry) =>
        keyword(null, "2026-12-24", {
          keyword: entry.keyword,
          position: entry.after,
          previousPosition: entry.before,
          movement: scenarioMovement(entry),
        }),
      ),
    );
    expect(summary).toMatchObject({
      improved: SCENARIO_EXPECTED.improved,
      declined: SCENARIO_EXPECTED.declined,
    });
    expect(summary.movedOn).toEqual({ from: "2026-12-24", to: "2026-12-24" });
  });

  it("leaves out paused and waiting keywords, which no list shows", () => {
    const summary = summarizeRankings([
      keyword(3, "2026-12-24", { active: false }),
      keyword(-3, "2026-12-24", { pending: true }),
    ]);
    expect(summary).toMatchObject({ improved: 0, declined: 0 });
  });
});
