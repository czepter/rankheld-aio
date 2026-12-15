import { describe, expect, it } from "vitest";

import {
  isMissingForOwn,
  missingTerms,
  termRows,
  type TermList,
} from "../missing-terms";

const list = (
  terms: [string, number][],
  total = 1000,
  cutoff = 2,
): TermList => ({
  terms,
  total,
  cutoff,
});

describe("isMissingForOwn", () => {
  it("needs every rival to have the term often enough", () => {
    expect(isMissingForOwn(null, 2, [3, 5])).toBe(true);
    expect(isMissingForOwn(null, 2, [3, 2])).toBe(false);
    expect(isMissingForOwn(null, 2, [3, null])).toBe(false);
    expect(isMissingForOwn(4, 2, [3, 5])).toBe(false);
    expect(isMissingForOwn(null, 2, [])).toBe(false);
  });

  it("skips a term the own list may have cut", () => {
    expect(isMissingForOwn(null, 5, [4, 6])).toBe(false);
    expect(isMissingForOwn(null, 5, [5, 6])).toBe(true);
  });
});

describe("missingTerms", () => {
  const own = list([["alpha", 6]]);
  const rivalA = list([
    ["alpha", 5],
    ["beta", 8],
    ["gamma", 3],
    ["delta", 2],
  ]);
  const rivalB = list([
    ["beta", 4],
    ["gamma", 9],
    ["delta", 5],
  ]);

  it("lists terms both rivals use and own lacks, strongest first", () => {
    const { items, total } = missingTerms(own, [rivalA, rivalB]);
    expect(total).toBe(2);
    expect(items.map((i) => i.term)).toEqual(["beta", "gamma"]);
    expect(items[0]).toMatchObject({
      ownPer1000: 0,
      rivalPer1000: [8, 4],
      rivalCounts: [8, 4],
    });
  });

  it("works with one rival and respects the limit", () => {
    expect(missingTerms(own, [rivalA]).items.map((i) => i.term)).toEqual([
      "beta",
      "gamma",
    ]);
    expect(missingTerms(own, [rivalA], { limit: 1 })).toMatchObject({
      total: 2,
    });
    expect(missingTerms(own, [rivalA], { limit: 1 }).items).toHaveLength(1);
  });

  it("breaks ties by term", () => {
    const tied = list([
      ["zeta", 4],
      ["alle", 4],
    ]);
    expect(missingTerms(list([]), [tied]).items.map((i) => i.term)).toEqual([
      "alle",
      "zeta",
    ]);
  });

  it("agrees with the term rows", () => {
    const rows = termRows([own, rivalA, rivalB], { limit: Infinity });
    expect(rows.rows.filter((r) => r.missingForOwn)).toHaveLength(
      missingTerms(own, [rivalA, rivalB]).total,
    );
  });
});

describe("termRows", () => {
  const own = list([["alpha", 6]], 2000);
  const rival = list(
    [
      ["alpha", 5],
      ["beta", 9],
    ],
    1000,
    2,
  );

  it("reports counts per page, below-cutoff and the union size", () => {
    const { rows, total } = termRows([own, rival, null]);
    expect(total).toBe(2);
    const beta = rows.find((r) => r.term === "beta")!;
    expect(beta.counts).toEqual([0, 9, null]);
    expect(beta.belowCutoff).toEqual([true, false, false]);
    expect(beta.per1000).toEqual([0, 9, null]);
    expect(beta.missingForOwn).toBe(true);
    const alpha = rows.find((r) => r.term === "alpha")!;
    expect(alpha.per1000).toEqual([3, 5, null]);
    expect(alpha.missingForOwn).toBe(false);
  });

  it("orders by summed density and limits the rows", () => {
    const { rows, total } = termRows([own, rival], { limit: 1 });
    expect(rows.map((r) => r.term)).toEqual(["beta"]);
    expect(total).toBe(2);
  });

  it("never marks missing when own was not read", () => {
    expect(
      termRows([null, rival, rival]).rows.some((r) => r.missingForOwn),
    ).toBe(false);
  });
});
