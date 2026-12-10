import { describe, expect, it } from "vitest";

import { ctrPercent, groupCandidates, positionChange } from "../candidates";

const row = (overrides: Record<string, unknown> = {}) =>
  ({
    pageUrl: "/a",
    query: "q",
    kind: "reach",
    clicks: 2,
    impressions: 100,
    position: 7.123,
    possibleClicks: 4.26,
    pageReachClicks: 6,
    pageSnippetClicks: 3,
    pageImpressions: 400,
    ...overrides,
  }) as never;

describe("groupCandidates", () => {
  it("groups rows by page in order and sums the page value", () => {
    const pages = groupCandidates([
      row({ query: "one" }),
      row({ query: "two", possibleClicks: 1 }),
      row({
        pageUrl: "/b",
        query: "three",
        pageReachClicks: 1,
        pageSnippetClicks: 4,
      }),
    ]);
    expect(pages.map((page) => [page.pageUrl, page.queries.length])).toEqual([
      ["/a", 2],
      ["/b", 1],
    ]);
    expect(pages[0]).toMatchObject({
      possibleClicks: 9,
      basis: "reach",
      impressions: 400,
    });
    expect(pages[1]).toMatchObject({ possibleClicks: 5, basis: "snippet" });
    expect(pages[0]?.queries[0]).toMatchObject({
      position: 7.12,
      possibleClicks: 4.3,
    });
  });

  it("gives a tie to reach", () => {
    const [page] = groupCandidates([
      row({ pageReachClicks: 2, pageSnippetClicks: 2 }),
    ]);
    expect(page?.basis).toBe("reach");
  });
});

describe("helpers", () => {
  it("positionChange is positive when the position improved", () => {
    expect(positionChange(9.04, 7.5)).toBe(1.5);
    expect(positionChange(undefined, 7)).toBeNull();
    expect(positionChange(7, 7)).toBe(0);
  });

  it("ctrPercent has two decimals and survives zero impressions", () => {
    expect(ctrPercent(1, 3)).toBe(33.33);
    expect(ctrPercent(1, 0)).toBe(0);
  });
});
