import { describe, expect, it } from "vitest";

import {
  coverageStatus,
  depthOfResultCount,
  isLossConfirmable,
  isPositionKnown,
  listCoverage,
  SHORT_LIST_MEASURED_DEPTH,
} from "../serp-coverage";

const row = (over: Partial<Parameters<typeof listCoverage>[0]> = {}) => ({
  status: "ok" as const,
  depthRequested: 50,
  depthFetched: 50,
  resultCount: 50,
  seResultsCount: null as number | null,
  ...over,
});

describe("listCoverage", () => {
  it("is complete for a list delivered to the measurement depth", () => {
    expect(listCoverage(row(), 50)).toEqual({
      complete: true,
      fullDepth: true,
      checkedDepth: 50,
    });
  });

  // The stored rows of 2026-12-16/17: ok, depth_fetched 50, but 30 results.
  // Measured to 30 since RANKH-169, not to the stored 50.
  it("reads a stored ok row that ended at 30 of 50 as checked to 30", () => {
    expect(listCoverage(row({ resultCount: 30 }), 50)).toEqual({
      complete: true,
      fullDepth: false,
      checkedDepth: 30,
    });
  });

  it("reads a new short row by its stored depth", () => {
    expect(
      listCoverage(
        row({ status: "partial", depthFetched: 30, resultCount: 30 }),
        50,
      ),
    ).toEqual({ complete: true, fullDepth: false, checkedDepth: 30 });
  });

  it("is complete at a measurement depth of 30 for a list of 30", () => {
    expect(
      listCoverage(
        row({ status: "partial", depthFetched: 30, resultCount: 30 }),
        30,
      ),
    ).toEqual({ complete: true, fullDepth: true, checkedDepth: 30 });
  });

  it("takes a short last page as reaching it", () => {
    expect(listCoverage(row({ resultCount: 46 }), 50).complete).toBe(true);
  });

  it("is complete for a list asked for less than the measurement depth", () => {
    expect(
      listCoverage(row({ depthRequested: 20, depthFetched: 20 }), 50),
    ).toEqual({ complete: true, fullDepth: true, checkedDepth: 20 });
  });

  it("keeps the gapless depth of a list with a hole", () => {
    expect(
      listCoverage(row({ status: "partial", depthFetched: 10 }), 50),
    ).toEqual({ complete: false, fullDepth: false, checkedDepth: 10 });
  });

  it("is complete with an unknown depth for a day without diagnostics", () => {
    expect(listCoverage(row({ status: null }), 50)).toEqual({
      complete: true,
      fullDepth: true,
      checkedDepth: null,
    });
    expect(listCoverage(row({ status: "unknown_legacy" }), 50)).toEqual({
      complete: true,
      fullDepth: true,
      checkedDepth: null,
    });
  });

  it("is incomplete at depth 0 for a failed or empty day", () => {
    expect(listCoverage(row({ status: "failed" }), 50)).toEqual({
      complete: false,
      fullDepth: false,
      checkedDepth: 0,
    });
    expect(listCoverage(row({ status: "empty" }), 50)).toEqual({
      complete: false,
      fullDepth: false,
      checkedDepth: 0,
    });
  });
});

describe("isPositionKnown", () => {
  const short = { complete: false, checkedDepth: 30 };
  it("knows a position found in a short list", () => {
    expect(isPositionKnown(12, short)).toBe(true);
  });
  it("does not know a position missing from a short list", () => {
    expect(isPositionKnown(null, short)).toBe(false);
  });
  it("knows a missing position in a complete list: not found", () => {
    expect(isPositionKnown(null, { complete: true, checkedDepth: 50 })).toBe(
      true,
    );
  });
});

describe("coverageStatus", () => {
  it("maps coverage to the status isValidObservation reads", () => {
    expect(coverageStatus({ complete: true, checkedDepth: 50 })).toBe("ok");
    expect(coverageStatus({ complete: false, checkedDepth: 30 })).toBe(
      "partial",
    );
    expect(coverageStatus({ complete: false, checkedDepth: 0 })).toBe("failed");
  });
});

// A short list that holds every result there is.
describe("listCoverage: natural end of the list", () => {
  const short = (seResultsCount: number | null) =>
    listCoverage(
      row({
        status: "partial",
        depthFetched: 30,
        resultCount: 27,
        seResultsCount,
      }),
      50,
    );

  it("is complete when the reported total equals what the list holds", () => {
    expect(short(27)).toEqual({
      complete: true,
      fullDepth: true,
      checkedDepth: 50,
    });
  });

  // Since RANKH-169 the list of 27 counts as measured to 30 all the same;
  // only the strict reading still needs the natural end.
  it("is not full depth when the reported total is greater", () => {
    expect(short(29)).toEqual({
      complete: true,
      fullDepth: false,
      checkedDepth: 30,
    });
  });

  it("is not full depth without a reported total", () => {
    expect(short(null).fullDepth).toBe(false);
  });

  it("is not full depth for a reported total of 0 with results", () => {
    expect(short(0).fullDepth).toBe(false);
  });

  it("does not cover a hole before the end of the list", () => {
    expect(
      listCoverage(
        row({
          status: "partial",
          depthFetched: 10,
          resultCount: 20,
          seResultsCount: 20,
        }),
        50,
      ),
    ).toEqual({ complete: false, fullDepth: false, checkedDepth: 10 });
  });
});

// RANKH-169: a list that ends without a hole at 30 or later counts as
// measured to the depth it reached; alerts read only `fullDepth`.
describe("listCoverage: a list that ended at 30 or later", () => {
  /** A new row of a list that ended at `end`, asked for 50. */
  const ended = (end: number, over: Parameters<typeof row>[0] = {}) =>
    row({
      status: end >= 50 ? "ok" : "partial",
      depthFetched: depthOfResultCount(end),
      resultCount: end,
      ...over,
    });

  it("names its threshold", () => {
    expect(SHORT_LIST_MEASURED_DEPTH).toBe(30);
  });

  it.each([
    [20, { complete: false, fullDepth: false, checkedDepth: 20 }],
    [30, { complete: true, fullDepth: false, checkedDepth: 30 }],
    [40, { complete: true, fullDepth: false, checkedDepth: 40 }],
    [50, { complete: true, fullDepth: true, checkedDepth: 50 }],
  ])("at measurement depth 50, a list ending at %i", (end, expected) => {
    expect(listCoverage(ended(end), 50)).toEqual(expected);
  });

  // A gapless list whose last result is 21 to 29 reached the third result
  // page: checked to 30 (decided with RANKH-169), even while Google reports
  // more results than it sent.
  it.each([
    [27, { complete: true, fullDepth: false, checkedDepth: 30 }],
    [21, { complete: true, fullDepth: false, checkedDepth: 30 }],
    [20, { complete: false, fullDepth: false, checkedDepth: 20 }],
  ])(
    "at measurement depth 50, a gapless list whose last result is %i",
    (end, expected) => {
      expect(listCoverage(ended(end, { seResultsCount: 4200 }), 50)).toEqual(
        expected,
      );
    },
  );

  // The depth is read in whole result pages (depthOfResultCount): the third
  // page reached is 30, whether its last organic result is 29 or 30.
  it("counts a list whose last result is 29 or 30 alike", () => {
    expect(listCoverage(ended(29), 50)).toEqual(listCoverage(ended(30), 50));
    expect(listCoverage(ended(29), 50).complete).toBe(true);
  });

  it("is full depth at measurement depth 30 for a list ending at 30", () => {
    expect(listCoverage(ended(30), 30)).toEqual({
      complete: true,
      fullDepth: true,
      checkedDepth: 30,
    });
  });

  it("is full depth at measurement depth 10 for any list reaching 10", () => {
    expect(listCoverage(ended(20), 10)).toEqual({
      complete: true,
      fullDepth: true,
      checkedDepth: 10,
    });
  });

  it("stays incomplete at measurement depth 30 for a list ending at 20", () => {
    expect(listCoverage(ended(20), 30)).toEqual({
      complete: false,
      fullDepth: false,
      checkedDepth: 20,
    });
  });

  it("stays incomplete with a failed page before the end, also past 30", () => {
    // Page 4 failed, page 5 came back: the gapless depth is 30.
    expect(
      listCoverage(
        row({
          status: "partial",
          depthFetched: 30,
          resultCount: 30,
          failedPages: [4],
        }),
        50,
      ),
    ).toEqual({ complete: false, fullDepth: false, checkedDepth: 30 });
  });

  it("finds a hole by the result count when the failed pages are not given", () => {
    // 38 results are four pages, but only three of them came back gapless.
    expect(
      listCoverage(
        row({ status: "partial", depthFetched: 30, resultCount: 38 }),
        50,
      ),
    ).toEqual({ complete: false, fullDepth: false, checkedDepth: 30 });
  });

  it("reads an old row with an overstated depth by its result count", () => {
    expect(
      listCoverage(row({ depthFetched: 50, resultCount: 34 }), 50),
    ).toEqual({ complete: true, fullDepth: false, checkedDepth: 40 });
  });

  it("leaves a legacy day as it was", () => {
    expect(listCoverage(row({ status: "unknown_legacy" }), 50)).toEqual({
      complete: true,
      fullDepth: true,
      checkedDepth: null,
    });
  });

  it("keeps a natural end before 30 as full depth", () => {
    expect(listCoverage(ended(18, { seResultsCount: 18 }), 50)).toEqual({
      complete: true,
      fullDepth: true,
      checkedDepth: 50,
    });
  });
});

describe("isLossConfirmable", () => {
  it("takes a missing page in a list measured to 30 of 50 for no loss", () => {
    const covered = listCoverage(
      row({ status: "partial", depthFetched: 30, resultCount: 30 }),
      50,
    );
    expect(isPositionKnown(null, covered)).toBe(true);
    expect(isLossConfirmable(null, covered)).toBe(false);
  });

  it("takes a missing page in a list of 30 at depth 30 for a loss", () => {
    const covered = listCoverage(
      row({ status: "partial", depthFetched: 30, resultCount: 30 }),
      30,
    );
    expect(isLossConfirmable(null, covered)).toBe(true);
  });

  it("knows a found page in any list", () => {
    expect(isLossConfirmable(12, { fullDepth: false })).toBe(true);
  });
});

describe("depthOfResultCount", () => {
  it("rounds up to whole result pages", () => {
    expect(depthOfResultCount(30)).toBe(30);
    expect(depthOfResultCount(27)).toBe(30);
    expect(depthOfResultCount(0)).toBe(0);
  });
});
