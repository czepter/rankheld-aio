import { describe, expect, it } from "vitest";
import {
  blockHit,
  compareSitesByKeyword,
  matchesBlockDomain,
  summarizeCompareSites,
} from "../competitor-block-presence";

function entry(
  domain: string | null,
  rank: number | null = 1,
  type = "compare_sites",
) {
  return {
    type,
    rank,
    domain,
    url: "https://rival.de/",
    title: "rival.de",
    blockRankAbsolute: 99,
    source: "rival.de",
  };
}

describe("matchesBlockDomain", () => {
  it.each([
    "rival.de",
    "RIVAL.DE",
    "www.rival.de",
    "WWW.Rival.de",
    "shop.rival.de",
    "www.shop.rival.de",
  ])("accepts %s for rival.de", (domain) => {
    expect(matchesBlockDomain(domain, "rival.de")).toBe(true);
  });

  it.each(["notrival.de", "rival.de.example.com", "rival.com", "www.", ""])(
    "rejects %j for rival.de",
    (domain) => {
      expect(matchesBlockDomain(domain, "rival.de")).toBe(false);
    },
  );

  it("rejects the parent of a tracked subdomain", () => {
    expect(matchesBlockDomain("rival.de", "shop.rival.de")).toBe(false);
  });

  it.each([null, undefined, 42])("rejects the non-string %j", (domain) => {
    expect(matchesBlockDomain(domain, "rival.de")).toBe(false);
  });

  it("matches nothing when the tracked domain is empty", () => {
    expect(matchesBlockDomain("rival.de", "")).toBe(false);
    // "rival.de." ends with "." + "", which must not count.
    expect(matchesBlockDomain("rival.de.", "")).toBe(false);
  });
});

describe("blockHit", () => {
  it("never falls back to url, title or source for a missing domain", () => {
    expect(blockHit([entry(null), entry("")], "rival.de")).toBeNull();
    const { domain: _domain, ...withoutDomain } = entry("rival.de");
    expect(blockHit([withoutDomain], "rival.de")).toBeNull();
  });

  it("ignores every other feature type", () => {
    expect(
      blockHit(
        [
          entry("rival.de", 1, "local_pack"),
          entry("rival.de", 1, "images"),
          entry("rival.de", 1, "people_also_ask"),
        ],
        "rival.de",
      ),
    ).toBeNull();
  });

  it("takes the smallest rank of several entries, whatever their order", () => {
    const entries = [
      entry("rival.de", 7),
      entry("shop.rival.de", 3),
      entry("www.rival.de", null),
      entry("other.de", 1),
    ];
    expect(blockHit(entries, "rival.de")).toEqual({ position: 3 });
    expect(blockHit([...entries].reverse(), "rival.de")).toEqual({
      position: 3,
    });
  });

  it("counts a hit with a null position when no entry has a numeric rank", () => {
    expect(
      blockHit([entry("rival.de", null), entry("rival.de", null)], "rival.de"),
    ).toEqual({ position: null });
  });

  it.each([null, undefined, "compare_sites", 3, { type: "compare_sites" }])(
    "tolerates the non-array value %j",
    (value) => {
      expect(blockHit(value, "rival.de")).toBeNull();
    },
  );

  it("tolerates non-object elements", () => {
    expect(
      blockHit(
        [null, undefined, "rival.de", 4, entry("rival.de", 2)],
        "rival.de",
      ),
    ).toEqual({ position: 2 });
  });
});

describe("summarizeCompareSites", () => {
  it("counts every row once, however many entries it holds", () => {
    const rows = [
      { featureItems: [entry("rival.de", 1), entry("shop.rival.de", 2)] },
      { featureItems: [entry("other.de", 1)] },
      { featureItems: [] },
      { featureItems: null },
      {},
    ];
    expect(summarizeCompareSites(rows, "rival.de")).toEqual({
      compareSitesDays: 1,
      measuredDays: 5,
    });
  });

  it("is zero over zero without rows", () => {
    expect(summarizeCompareSites([], "rival.de")).toEqual({
      compareSitesDays: 0,
      measuredDays: 0,
    });
  });
});

describe("compareSitesByKeyword", () => {
  function row(serpKeywordId: number, date: string, featureItems: unknown) {
    return { serpKeywordId, date, featureItems };
  }

  const hit = (rank: number | null) => [entry("rival.de", rank)];

  it("lets the newest hit decide position and date, in any row order", () => {
    const rows = [
      row(1, "2026-07-02", hit(4)),
      // newer, but without the domain: must not clear the hit above
      row(1, "2026-07-04", [entry("other.de", 1)]),
      row(1, "2026-07-01", hit(1)),
      row(1, "2026-07-03", hit(6)),
    ];
    const keywords = [{ cuid: "kw-a", keyword: "a", serpKeywordId: 1 }];
    const expected = [
      {
        cuid: "kw-a",
        keyword: "a",
        position: 6,
        lastSeenDate: "2026-07-03",
        compareSitesDays: 3,
        measuredDays: 4,
      },
    ];

    expect(compareSitesByKeyword(rows, keywords, "rival.de")).toEqual(expected);
    expect(
      compareSitesByKeyword([...rows].reverse(), keywords, "rival.de"),
    ).toEqual(expected);
  });

  it("does not fall back to an older rank when the newest hit has none", () => {
    const keywords = [{ cuid: "kw-a", keyword: "a", serpKeywordId: 1 }];
    const [result] = compareSitesByKeyword(
      [row(1, "2026-07-02", hit(null)), row(1, "2026-07-01", hit(2))],
      keywords,
      "rival.de",
    );
    expect(result?.position).toBeNull();
    expect(result?.lastSeenDate).toBe("2026-07-02");
  });

  it("leaves out keywords without a hit", () => {
    const keywords = [
      { cuid: "kw-a", keyword: "a", serpKeywordId: 1 },
      { cuid: "kw-b", keyword: "b", serpKeywordId: 2 },
      { cuid: "kw-c", keyword: "c", serpKeywordId: 3 },
    ];
    expect(
      compareSitesByKeyword(
        [row(1, "2026-07-01", hit(1)), row(2, "2026-07-01", [])],
        keywords,
        "rival.de",
      ).map((entry) => entry.cuid),
    ).toEqual(["kw-a"]);
  });

  it("orders by count, then position with null last, then keyword, then cuid", () => {
    // [cuid, keyword, ranks per measured day]
    const fixture: [string, string, (number | null)[]][] = [
      ["kw-null", "aaa", [null]],
      ["kw-pos-5", "aaa", [5]],
      ["kw-two-days", "zzz", [9, 9]],
      ["kw-zebra", "zebra", [2]],
      ["kw-twin-2", "apfel", [2]],
      // "de" collation sorts the umlaut next to "a", not behind "z"
      ["kw-umlaut", "ärger", [2]],
      ["kw-twin-1", "apfel", [2]],
    ];
    const keywords = fixture.map(([cuid, keyword], index) => ({
      cuid,
      keyword,
      serpKeywordId: index + 1,
    }));
    const rows = fixture.flatMap(([, , ranks], index) =>
      ranks.map((rank, day) =>
        row(index + 1, `2026-07-0${day + 1}`, hit(rank)),
      ),
    );
    const expected = [
      "kw-two-days",
      "kw-twin-1",
      "kw-twin-2",
      "kw-umlaut",
      "kw-zebra",
      "kw-pos-5",
      "kw-null",
    ];

    const order = (input: typeof keywords) =>
      compareSitesByKeyword(rows, input, "rival.de").map((entry) => entry.cuid);

    expect(order(keywords)).toEqual(expected);
    expect(order([...keywords].reverse())).toEqual(expected);
  });
});
