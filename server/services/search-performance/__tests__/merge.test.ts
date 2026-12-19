import { describe, expect, it } from "vitest";

import {
  changeBetween,
  combineGroup,
  combineMember,
  combinePosition,
  ctrOf,
  mergePageLists,
  mergeQueryLists,
  type CombinedPageRow,
  type CombinedQueryRow,
} from "../merge";

const googleQuery = (
  patch: Partial<CombinedQueryRow> = {},
): CombinedQueryRow => ({
  id: "k1",
  query: "wedding photos",
  firstSeenDate: "2026-01-01",
  lastSeenDate: "2026-12-01",
  isNew: false,
  targetPage: null,
  targetStatus: "unset",
  clicks: 10,
  impressions: 100,
  ctr: 10,
  position: 4,
  change: 0,
  ...patch,
});

const describeBingOnly = (query: string) => ({
  id: query,
  firstSeenDate: null,
  lastSeenDate: null,
  targetPage: null,
  targetStatus: "unset",
});

const queryInput = {
  googlePrevious: new Map(),
  bingPrevious: new Map(),
  bingHasEarlier: false,
  startDate: "2026-11-01",
  describeBingOnly,
};

describe("combinePosition", () => {
  it("weights by impressions", () => {
    expect(
      combinePosition([
        { position: 2, impressions: 100 },
        { position: 8, impressions: 300 },
      ]),
    ).toBeCloseTo(6.5);
  });

  it("ignores missing and zero positions", () => {
    expect(
      combinePosition([
        { position: null, impressions: 50 },
        { position: 0, impressions: 50 },
        { position: 3, impressions: 10 },
      ]),
    ).toBe(3);
    expect(combinePosition([null, { position: null, impressions: 5 }])).toBe(
      null,
    );
  });
});

describe("ctrOf and changeBetween", () => {
  it("derives the click rate from the sums", () => {
    expect(ctrOf(30, 400)).toBe(7.5);
    expect(ctrOf(1, 0)).toBe(0);
  });

  it("is previous minus current, 0 without both", () => {
    expect(changeBetween(3, 5)).toBe(2);
    expect(changeBetween(null, 5)).toBe(0);
  });
});

describe("mergeQueryLists", () => {
  it("sums one row per normalized query", () => {
    const rows = mergeQueryLists({
      ...queryInput,
      google: [googleQuery()],
      bing: [
        {
          query: "Wedding  Photos",
          clicks: 30,
          impressions: 300,
          impressionPosition: 8,
          firstSeen: "2026-11-02",
          lastSeen: "2026-11-23",
        },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "k1",
      clicks: 40,
      impressions: 400,
      ctr: 10,
      position: 7,
    });
  });

  it("adds a row that only Bing has, with the Bing description", () => {
    const rows = mergeQueryLists({
      ...queryInput,
      google: [googleQuery()],
      bing: [
        {
          query: "only on bing",
          clicks: 50,
          impressions: 200,
          impressionPosition: 3,
          firstSeen: "2026-11-02",
          lastSeen: "2026-11-23",
        },
      ],
    });
    expect(rows.map((row) => row.query)).toEqual([
      "only on bing",
      "wedding photos",
    ]);
    expect(rows[0]).toMatchObject({ id: "only on bing", position: 3 });
  });

  it("compares the combined position with the compare period", () => {
    const rows = mergeQueryLists({
      ...queryInput,
      google: [googleQuery({ position: 4, impressions: 100 })],
      googlePrevious: new Map([
        ["wedding photos", { impressions: 100, position: 6 }],
      ]),
      bing: [
        {
          query: "wedding photos",
          clicks: 1,
          impressions: 100,
          impressionPosition: 4,
          firstSeen: null,
          lastSeen: null,
        },
      ],
      bingPrevious: new Map([
        ["wedding photos", { impressions: 100, position: 10 }],
      ]),
    });
    // 4 now, 8 before: better by 4
    expect(rows[0]!.change).toBe(4);
  });

  it("keeps the synthetic row and caps the list", () => {
    const rows = mergeQueryLists({
      ...queryInput,
      google: [
        googleQuery({ id: "a", query: "a", clicks: 5 }),
        googleQuery({
          id: "n",
          query: "(not assigned)",
          clicks: 9,
          isSynthetic: true,
        }),
      ],
      bing: [],
      cap: 2,
    });
    expect(rows.map((row) => row.id)).toEqual(["n", "a"]);
  });

  it("marks a Bing-only query new when Bing has earlier weeks", () => {
    const bing = {
      query: "fresh",
      clicks: 1,
      impressions: 10,
      impressionPosition: 5,
      firstSeen: "2026-11-09",
      lastSeen: "2026-11-09",
    };
    expect(
      mergeQueryLists({ ...queryInput, google: [], bing: [bing] })[0]!.isNew,
    ).toBe(false);
    expect(
      mergeQueryLists({
        ...queryInput,
        bingHasEarlier: true,
        google: [],
        bing: [bing],
      })[0]!.isNew,
    ).toBe(true);
  });
});

describe("mergePageLists", () => {
  const googlePage = (
    patch: Partial<CombinedPageRow> = {},
  ): CombinedPageRow => ({
    id: "p1",
    url: "https://example.com/pricing",
    title: "Pricing",
    statusCode: 200,
    clicks: 10,
    impressions: 100,
    ctr: 10,
    position: 2,
    isNew: false,
    change: 0,
    ...patch,
  });
  const pageInput = {
    googlePrevious: new Map(),
    bingPrevious: new Map(),
    bingHasEarlier: false,
    startDate: "2026-11-01",
  };

  it("meets Google and Bing on the page key", () => {
    const rows = mergePageLists({
      ...pageInput,
      google: [googlePage()],
      bing: [
        {
          url: "https://example.com/pricing/",
          identity: {
            cuid: "p1",
            url: "https://example.com/pricing",
            title: "Pricing",
            statusCode: 200,
          },
          clicks: 10,
          impressions: 100,
          impressionPosition: 4,
          firstSeen: null,
        },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "p1",
      clicks: 20,
      impressions: 200,
      position: 3,
    });
  });

  it("keeps a Bing page of no project page as an unmatched row", () => {
    const rows = mergePageLists({
      ...pageInput,
      google: [googlePage()],
      bing: [
        {
          url: "https://example.com/old?x=1",
          identity: null,
          clicks: 99,
          impressions: 100,
          impressionPosition: 7,
          firstSeen: null,
        },
      ],
    });
    expect(rows[0]).toMatchObject({
      id: "https://example.com/old?x=1",
      unmatched: true,
      clicks: 99,
    });
  });
});

describe("combineGroup", () => {
  const group = {
    id: "g1",
    name: "weddings",
    ruleCount: 1,
    matchedQueryCount: 3,
    capped: false,
    clicks: 100,
    impressions: 1000,
    ctr: 10,
    position: 4,
    change: 1,
    deltaClicks: 20,
    deltaImpressions: 100,
    rules: [],
    ruleTree: [],
  };

  it("sums both sources and the member count is the larger one", () => {
    const result = combineGroup({
      group,
      includeGoogle: true,
      bing: { clicks: 50, impressions: 1000, position: 8, totalMembers: 5 },
      bingPrevious: null,
    });
    expect(result).toMatchObject({
      clicks: 150,
      impressions: 2000,
      ctr: 7.5,
      position: 6,
      matchedQueryCount: 5,
    });
  });

  it("carries Bing alone for the Bing source", () => {
    const result = combineGroup({
      group,
      includeGoogle: false,
      bing: { clicks: 5, impressions: 50, position: 9, totalMembers: 2 },
      bingPrevious: {
        clicks: 1,
        impressions: 10,
        position: 10,
        totalMembers: 2,
      },
    });
    expect(result).toMatchObject({
      clicks: 5,
      impressions: 50,
      position: 9,
      change: 1,
      deltaClicks: 4,
      deltaImpressions: 40,
    });
  });
});

describe("combineMember", () => {
  it("adds Bing to a Google member", () => {
    const row = combineMember({
      id: "m1",
      query: "q",
      google: { clicks: 1, impressions: 10, position: 2, change: 0 },
      bing: { clicks: 2, impressions: 10, position: 4 },
      bingPrevious: null,
    });
    expect(row).toMatchObject({ clicks: 3, impressions: 20, position: 3 });
  });
});
