import { describe, expect, it } from "vitest";

import {
  coverageStatus,
  depthOfResultCount,
  isPositionKnown,
  listCoverage,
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
      checkedDepth: 50,
    });
  });

  // The stored rows of 2026-12-16/17: ok, depth_fetched 50, but 30 results.
  it("reads a stored ok row that ended at 30 of 50 as checked to 30", () => {
    expect(listCoverage(row({ resultCount: 30 }), 50)).toEqual({
      complete: false,
      checkedDepth: 30,
    });
  });

  it("reads a new short row by its stored depth", () => {
    expect(
      listCoverage(
        row({ status: "partial", depthFetched: 30, resultCount: 30 }),
        50,
      ),
    ).toEqual({ complete: false, checkedDepth: 30 });
  });

  it("is complete at a measurement depth of 30 for a list of 30", () => {
    expect(
      listCoverage(
        row({ status: "partial", depthFetched: 30, resultCount: 30 }),
        30,
      ),
    ).toEqual({ complete: true, checkedDepth: 30 });
  });

  it("takes a short last page as reaching it", () => {
    expect(listCoverage(row({ resultCount: 46 }), 50).complete).toBe(true);
  });

  it("is complete for a list asked for less than the measurement depth", () => {
    expect(
      listCoverage(row({ depthRequested: 20, depthFetched: 20 }), 50),
    ).toEqual({ complete: true, checkedDepth: 20 });
  });

  it("keeps the gapless depth of a list with a hole", () => {
    expect(
      listCoverage(row({ status: "partial", depthFetched: 10 }), 50),
    ).toEqual({ complete: false, checkedDepth: 10 });
  });

  it("is complete with an unknown depth for a day without diagnostics", () => {
    expect(listCoverage(row({ status: null }), 50)).toEqual({
      complete: true,
      checkedDepth: null,
    });
    expect(listCoverage(row({ status: "unknown_legacy" }), 50)).toEqual({
      complete: true,
      checkedDepth: null,
    });
  });

  it("is incomplete at depth 0 for a failed or empty day", () => {
    expect(listCoverage(row({ status: "failed" }), 50)).toEqual({
      complete: false,
      checkedDepth: 0,
    });
    expect(listCoverage(row({ status: "empty" }), 50)).toEqual({
      complete: false,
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
    expect(short(27)).toEqual({ complete: true, checkedDepth: 50 });
  });

  it("stays unknown when the reported total is greater", () => {
    expect(short(29)).toEqual({ complete: false, checkedDepth: 30 });
  });

  it("stays unknown without a reported total", () => {
    expect(short(null).complete).toBe(false);
  });

  it("stays unknown for a reported total of 0 with results", () => {
    expect(short(0).complete).toBe(false);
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
    ).toEqual({ complete: false, checkedDepth: 10 });
  });
});

describe("depthOfResultCount", () => {
  it("rounds up to whole result pages", () => {
    expect(depthOfResultCount(30)).toBe(30);
    expect(depthOfResultCount(27)).toBe(30);
    expect(depthOfResultCount(0)).toBe(0);
  });
});
