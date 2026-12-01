import { describe, expect, it } from "vitest";
import { summarizeSerpGroup } from "./serp-group-summary";

const keyword = (position: number | null, searchVolume: number | null) => ({
  position,
  searchVolume,
});

describe("SERP group summary", () => {
  it("counts ranking members and the top places", () => {
    expect(
      summarizeSerpGroup([
        keyword(2, 100),
        keyword(8, null),
        keyword(30, 50),
        keyword(null, null),
      ]),
    ).toEqual({
      count: 4,
      ranking: 3,
      avgPosition: 13.3,
      top3: 1,
      top10: 2,
      volume: 150,
    });
  });

  it("has no volume sum and no average while nothing is known", () => {
    expect(summarizeSerpGroup([keyword(null, null)])).toMatchObject({
      avgPosition: null,
      volume: null,
      ranking: 0,
    });
  });
});
