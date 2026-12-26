import { describe, expect, it } from "vitest";

import {
  byLargestMovement,
  movementEnds,
  movementPlaces,
  rankMovement,
  rankSide,
  type RankMovement,
  type RankSide,
} from "../rank-movement";
import { listCoverage } from "../serp-coverage";

/** A complete list checked to `depth`, with the page at `rank` or not in it. */
const complete = (rank: number | null, depth: number): RankSide => ({
  rank,
  known: true,
  depth,
});
/** A list that ended early (or failed) without the page. */
const short = (depth: number): RankSide => ({
  rank: null,
  known: false,
  depth,
});

describe("rankMovement: leaving a complete list (criterion 1)", () => {
  it("counts a keyword gone from a complete list of 30 as fallen, 4 → 30+", () => {
    const movement = rankMovement(complete(4, 30), complete(null, 30));
    expect(movement).toEqual({ kind: "left", from: 4, depth: 30 });
    expect(movementEnds(movement!)).toEqual({ from: "4", to: "30+" });
    expect(movementPlaces(movement!)).toBeLessThan(0);
  });

  it("names the depth of the measurements, 4 → 100+ at depth 100", () => {
    const movement = rankMovement(complete(4, 100), complete(null, 100));
    expect(movementEnds(movement!)).toEqual({ from: "4", to: "100+" });
  });

  it("counts place 30 at depth 30 as leaving", () => {
    expect(rankMovement(complete(30, 30), complete(null, 30))).toEqual({
      kind: "left",
      from: 30,
      depth: 30,
    });
  });

  it("works at depth 10: 10 → 10+", () => {
    const movement = rankMovement(complete(10, 10), complete(null, 10));
    expect(movementEnds(movement!)).toEqual({ from: "10", to: "10+" });
  });
});

describe("rankMovement: entering a complete list (criterion 2)", () => {
  it("counts a keyword new in the list after a complete one as risen, 30+ → 4", () => {
    const movement = rankMovement(complete(null, 30), complete(4, 30));
    expect(movement).toEqual({ kind: "entered", to: 4, depth: 30 });
    expect(movementEnds(movement!)).toEqual({ from: "30+", to: "4" });
    expect(movementPlaces(movement!)).toBeGreaterThan(0);
  });

  it("counts place 30 at depth 30 as entering", () => {
    expect(rankMovement(complete(null, 30), complete(30, 30))).toEqual({
      kind: "entered",
      to: 30,
      depth: 30,
    });
  });

  it("counts no first measurement as a gain", () => {
    expect(rankMovement(null, complete(4, 30))).toBeNull();
    expect(rankMovement(undefined, complete(4, 30))).toBeNull();
  });
});

describe("rankMovement: short and failed lists (criterion 3)", () => {
  it("leaves a keyword missing from a short current list unknown", () => {
    expect(rankMovement(complete(4, 30), short(20))).toBeNull();
  });

  it("leaves a keyword after a short previous list unknown", () => {
    expect(rankMovement(short(20), complete(4, 30))).toBeNull();
  });

  it("leaves failed measurements unknown, before or after", () => {
    const failed = rankSide(
      null,
      listCoverage(
        {
          status: "failed",
          depthRequested: 30,
          depthFetched: 0,
          resultCount: null,
          seResultsCount: null,
        },
        30,
      ),
    );
    expect(rankMovement(complete(4, 30), failed)).toBeNull();
    expect(rankMovement(failed, complete(4, 30))).toBeNull();
  });

  it("takes the coverage of a stored list: a list of 20 of 30 is short", () => {
    const coverage = listCoverage(
      {
        status: "partial",
        depthRequested: 30,
        depthFetched: 20,
        resultCount: 20,
        seResultsCount: null,
      },
      30,
    );
    expect(rankSide(null, coverage)).toEqual({
      rank: null,
      known: false,
      depth: 20,
    });
  });

  it("tells nothing without a recorded depth", () => {
    expect(
      rankMovement(complete(4, 30), { rank: null, known: true, depth: null }),
    ).toBeNull();
  });
});

describe("rankMovement: a changed depth alone (criterion 4)", () => {
  it("is no movement: 45 at depth 100, then depth 30 without the page", () => {
    expect(rankMovement(complete(45, 100), complete(null, 30))).toBeNull();
  });

  it("is a fall to the common depth: 5 at depth 100, then depth 30 without it", () => {
    const movement = rankMovement(complete(5, 100), complete(null, 30));
    expect(movementEnds(movement!)).toEqual({ from: "5", to: "30+" });
  });

  it("is no movement: depth 30 without the page, then 45 at depth 100", () => {
    expect(rankMovement(complete(null, 30), complete(45, 100))).toBeNull();
  });

  it("is a rise: depth 30 without the page, then 5 at depth 100, 30+ → 5", () => {
    const movement = rankMovement(complete(null, 30), complete(5, 100));
    expect(movementEnds(movement!)).toEqual({ from: "30+", to: "5" });
  });

  it("keeps the plain difference with two places: 45 at 100, then 20 at 30", () => {
    const movement = rankMovement(complete(45, 100), complete(20, 30));
    expect(movement).toEqual({ kind: "moved", from: 45, to: 20 });
    expect(movementPlaces(movement!)).toBe(25);
  });

  it("is no movement at depth 10 for a place past it: 11 at depth 100", () => {
    expect(rankMovement(complete(11, 100), complete(null, 10))).toBeNull();
  });

  it("is no movement for the same place", () => {
    expect(rankMovement(complete(4, 30), complete(4, 30))).toBeNull();
  });
});

describe("movementPlaces: the order (criterion 8)", () => {
  const left4: RankMovement = { kind: "left", from: 4, depth: 30 };
  const moved5to25: RankMovement = { kind: "moved", from: 5, to: 25 };
  const left29: RankMovement = { kind: "left", from: 29, depth: 30 };

  it("counts to the first place past the depth", () => {
    expect(movementPlaces(left4)).toBe(-27);
    expect(movementPlaces(moved5to25)).toBe(-20);
    expect(movementPlaces(left29)).toBe(-2);
    expect(movementPlaces({ kind: "left", from: 30, depth: 30 })).toBe(-1);
    expect(movementPlaces({ kind: "entered", to: 4, depth: 30 })).toBe(27);
    expect(movementPlaces({ kind: "left", from: 10, depth: 10 })).toBe(-1);
  });

  it("puts 4 → 30+ before 5 → 25 and 29 → 30+ after it", () => {
    expect([left29, moved5to25, left4].sort(byLargestMovement)).toEqual([
      left4,
      moved5to25,
      left29,
    ]);
  });
});

// RANKH-169: a list that ended at 30 of 50 counts as measured to 30, so only
// the top 30 both lists cover are compared.
describe("rankMovement: a list that ended at 30 of 50", () => {
  const thirty = listCoverage(
    {
      status: "partial",
      depthRequested: 50,
      depthFetched: 30,
      resultCount: 30,
      seResultsCount: null,
    },
    50,
  );
  const fifty = listCoverage(
    {
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      resultCount: 50,
      seResultsCount: null,
    },
    50,
  );

  it("is no movement from Platz 40 at depth 50 to not in the list of 30", () => {
    expect(rankMovement(rankSide(40, fifty), rankSide(null, thirty))).toBe(
      null,
    );
  });

  it("is 5 → 30+ from Platz 5 to not in the list of 30", () => {
    expect(rankMovement(rankSide(5, fifty), rankSide(null, thirty))).toEqual({
      kind: "left",
      from: 5,
      depth: 30,
    });
  });

  it("is 30+ → 12 from not in the list of 30 to Platz 12", () => {
    expect(rankMovement(rankSide(null, thirty), rankSide(12, fifty))).toEqual({
      kind: "entered",
      to: 12,
      depth: 30,
    });
  });
});
