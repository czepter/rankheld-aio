import { describe, expect, it } from "vitest";

import type { MoverRow, MoverSource } from "~~/shared/types/movers";
import { presentMover, splitMovers } from "./overview-movers";

const row = (
  source: MoverSource,
  delta: number,
  overrides: Partial<MoverRow> = {},
): MoverRow => ({
  key: `${source}:${delta}`,
  source,
  label: `${source} ${delta}`,
  delta,
  unit: "",
  current: "",
  before: null,
  after: null,
  path: null,
  ...overrides,
});

const keys = (rows: MoverRow[]) => rows.map((item) => item.key);

describe("splitMovers", () => {
  it("counts a falling LCP as a win and a rising one as a loss", () => {
    const { winners, losers } = splitMovers([
      row("onpage", -1.2),
      row("onpage", 2.2),
      row("serp", 3),
      row("serp", -4),
      row("gsc", 0),
    ]);

    expect(keys(winners)).toEqual(["serp:3", "onpage:-1.2"]);
    expect(keys(losers)).toEqual(["serp:-4", "onpage:2.2"]);
  });

  it("sorts within a source, deals the sources in turn and stops at five", () => {
    const { winners, losers } = splitMovers([
      row("gsc", 1),
      row("gsc", 6),
      row("gsc", 3),
      row("serp", 2),
      row("serp", 40),
      row("onpage", -0.6),
      row("onpage", -2),
    ]);

    expect(keys(winners)).toEqual([
      "gsc:6",
      "serp:40",
      "onpage:-2",
      "gsc:3",
      "serp:2",
    ]);
    expect(losers).toEqual([]);
  });

  it("is empty without movements", () => {
    expect(splitMovers([])).toEqual({ winners: [], losers: [] });
  });
});

describe("presentMover", () => {
  it("writes a Search Console position movement", () => {
    expect(
      presentMover(row("gsc", 4.4, { before: 14.2, after: 9.8 })),
    ).toMatchObject({
      source: "gsc",
      secondary: "Search Console · Position 14,2 → 9,8",
      value: "+4,4 Positionen",
      tone: "better",
      mono: false,
    });
  });

  it("writes SERP places, singular included", () => {
    expect(
      presentMover(row("serp", 8, { before: 14, after: 6 })),
    ).toMatchObject({
      secondary: "SERP Tracking · Position 14 → 6",
      value: "+8 Plätze",
    });
    expect(presentMover(row("serp", -1, { before: 3, after: 4 })).value).toBe(
      "−1 Platz",
    );
  });

  /* The server only sends a SERP mover with both positions (movers.test.ts):
     a missing side may as well be unknown, so it says nothing. */
  it("claims no entering or leaving for a missing position", () => {
    expect(
      presentMover(row("serp", 5, { before: null, after: 90 })).secondary,
    ).toBe("SERP Tracking");
    expect(
      presentMover(row("serp", -5, { before: 96, after: null })).secondary,
    ).toBe("SERP Tracking");
  });

  it("writes an LCP movement with the project-relative path", () => {
    expect(
      presentMover(
        row("onpage", 2.2, {
          label: "https://example.com/blog/limits",
          before: 2.1,
          after: 4.3,
        }),
        "https://www.example.com",
      ),
    ).toMatchObject({
      label: "/blog/limits",
      mono: true,
      secondary: "OnPage · LCP 2,1 s → 4,3 s",
      value: "+2,2 s",
      tone: "worse",
    });
  });

  it("keeps only the source when a side is unknown", () => {
    expect(presentMover(row("gsc", 2)).secondary).toBe("Search Console");
  });
});
