import { describe, expect, it } from "vitest";

import type {
  ComparisonSerpPage,
  PageComparisonScore,
} from "../../types/page-comparison";
import {
  goodMedian,
  lighthouseOf,
  perfectSignals,
  signalsOf,
} from "../__helpers__/page-comparison";
import { computeScore } from "../page-comparison-score";
import {
  computeBest,
  computeGaps,
  computeStandings,
  findingValue,
  GAP_FINDINGS,
  keywordDensityInRange,
  standingOf,
  STANDING_METRIC_KEYS,
  type StandingInput,
} from "../page-comparison-standing";

describe("standingOf with one rival", () => {
  it.each([
    [10, 5, "ahead"],
    [5, 5, "level"],
    [3, 5, "behind_both"],
  ])("own %i against %i is %s", (own, rival, expected) => {
    expect(standingOf(own, [rival])).toBe(expected);
  });
});

describe("standingOf with two rivals", () => {
  // cmp(own, rival) = value, so the rival sits opposite to it
  const sign = (value: -1 | 0 | 1) => 5 - value;
  it.each([
    [-1, -1, "behind_both"],
    [-1, 0, "between"],
    [-1, 1, "between"],
    [0, -1, "between"],
    [1, -1, "between"],
    [0, 0, "level"],
    [0, 1, "level"],
    [1, 0, "level"],
    [1, 1, "ahead"],
  ] as const)("signs (%i, %i) give %s", (a, b, expected) => {
    expect(standingOf(5, [sign(a), sign(b)])).toBe(expected);
  });
});

describe("standingOf edge cases", () => {
  it("honours the direction", () => {
    expect(standingOf(2, [5, 9], { direction: "lower" })).toBe("ahead");
    expect(standingOf(9, [5], { direction: "lower" })).toBe("behind_both");
  });

  it("treats a difference inside the tolerance as level", () => {
    const opts = { direction: "lower", relativeTolerance: 0.05 } as const;
    expect(standingOf(2.52, [2.4], opts)).toBe("level");
    expect(standingOf(2.6, [2.4], opts)).toBe("behind_both");
  });

  it("is null without own and without any rival value", () => {
    expect(standingOf(null, [1, 2])).toBeNull();
    expect(standingOf(1, [null, null])).toBeNull();
    expect(standingOf(1, [])).toBeNull();
  });

  it("compares with the one rival that has a value", () => {
    expect(standingOf(5, [null, 3])).toBe("ahead");
    expect(standingOf(2, [null, 3])).toBe("behind_both");
  });

  it("knows the density range", () => {
    expect(keywordDensityInRange(0.003)).toBe(true);
    expect(keywordDensityInRange(0.025)).toBe(true);
    expect(keywordDensityInRange(0.0029)).toBe(false);
    expect(keywordDensityInRange(0.0251)).toBe(false);
  });
});

const serp = (over: Partial<ComparisonSerpPage> = {}): ComparisonSerpPage => ({
  rank: 3,
  title: null,
  description: null,
  citedInAiOverview: false,
  isFeaturedSnippet: false,
  ...over,
});

function pageOf(
  signals: ReturnType<typeof signalsOf> | null,
  over: Partial<StandingInput> = {},
): StandingInput {
  const lighthouse = lighthouseOf(goodMedian);
  return {
    signals,
    lighthouse,
    serp: serp(),
    score: signals ? computeScore({ signals, lighthouse }) : null,
    backlinks: null,
    ...over,
  };
}

describe("computeStandings", () => {
  const own = pageOf(perfectSignals);
  const weak = pageOf(signalsOf());

  it("covers every metric key", () => {
    const result = computeStandings([own, weak]);
    expect(Object.keys(result)).toEqual(STANDING_METRIC_KEYS);
    expect(result["score.total"]).toBe("ahead");
    expect(result.mainWordCount).toBe("ahead");
    expect(result.imagesMissingAlt).toBe("level");
  });

  it("skips pages passed with null inputs", () => {
    const blocked = pageOf(null, { lighthouse: null, serp: null, score: null });
    const result = computeStandings([own, blocked, weak]);
    expect(result.mainWordCount).toBe("ahead");
    expect(computeStandings([own, blocked]).mainWordCount).toBeNull();
  });

  it("reads Lighthouse with a 5 percent tolerance", () => {
    const slower = pageOf(perfectSignals, {
      lighthouse: lighthouseOf({ lcpSeconds: 1.54 }),
    });
    expect(computeStandings([own, slower]).lcp).toBe("level");
    const slowest = pageOf(perfectSignals, {
      lighthouse: lighthouseOf({ lcpSeconds: 3 }),
    });
    expect(computeStandings([own, slowest]).lcp).toBe("ahead");
    expect(computeStandings([slowest, own]).lcp).toBe("behind_both");
  });

  it("reads a missing rank as 21 when somebody ranks, and is null when nobody does", () => {
    const ranked = pageOf(perfectSignals, { serp: serp({ rank: 5 }) });
    const unranked = pageOf(perfectSignals, { serp: serp({ rank: null }) });
    expect(computeStandings([ranked, unranked]).rank).toBe("ahead");
    expect(computeStandings([unranked, ranked]).rank).toBe("behind_both");
    expect(computeStandings([unranked, unranked]).rank).toBeNull();
  });

  it("reads referring domains from the paid read", () => {
    const reads = (n: number) => ({
      referringDomains: n,
      backlinks: n,
      referringPages: n,
      rank: null,
      spamScore: null,
      found: true,
      fetchedAt: "2026-12-14",
      cached: false,
      costUsd: null,
      readCount: 1,
    });
    const a = pageOf(perfectSignals, { backlinks: reads(40) });
    const b = pageOf(perfectSignals, { backlinks: reads(10) });
    expect(computeStandings([a, b]).referringDomains).toBe("ahead");
    expect(
      computeStandings([a, pageOf(perfectSignals)]).referringDomains,
    ).toBeNull();
  });
});

describe("computeBest", () => {
  it("lists the best slots, with ties, and counts leads per area", () => {
    const own = pageOf(perfectSignals);
    const weak = pageOf(signalsOf());
    const { best, leadCounts } = computeBest([own, weak, own]);
    expect(best.mainWordCount).toEqual([0, 2]);
    expect(best.imagesMissingAlt).toEqual([0, 1, 2]);
    expect(best["score.total"]).toEqual([0, 2]);
    expect(leadCounts.content[0]).toBeGreaterThan(leadCounts.content[1]!);
    expect(leadCounts.content[0]).toBe(leadCounts.content[2]);
    expect(Object.keys(leadCounts).sort()).toEqual([
      "content",
      "headings",
      "lighthouse",
      "links",
      "search",
      "trust",
    ]);
  });

  it("is empty where no page has a value and honours tolerance and direction", () => {
    const a = pageOf(perfectSignals, {
      lighthouse: lighthouseOf({ lcpSeconds: 1.5 }),
    });
    const b = pageOf(perfectSignals, {
      lighthouse: lighthouseOf({ lcpSeconds: 1.54 }),
    });
    const c = pageOf(perfectSignals, {
      lighthouse: lighthouseOf({ lcpSeconds: 2.5 }),
    });
    expect(computeBest([a, b, c]).best.lcp).toEqual([0, 1]);
    const bare = pageOf(null, { lighthouse: null, serp: null, score: null });
    expect(computeBest([bare, bare]).best.lcp).toEqual([]);
  });
});

describe("GAP_FINDINGS and findingValue", () => {
  const read = pageOf(perfectSignals);
  const full = computeScore({
    signals: perfectSignals,
    lighthouse: lighthouseOf(goodMedian),
  });

  it("covers every check id exactly once", () => {
    const ids = full.areas.flatMap((area) =>
      area.checks.map((c) => `${area.key}.${c.id}`),
    );
    const covered = GAP_FINDINGS.flatMap((f) =>
      f.checks.map((id) => `${f.area}.${id}`),
    );
    expect([...covered].sort()).toEqual([...ids].sort());
    expect(new Set(GAP_FINDINGS.map((f) => f.key)).size).toBe(
      GAP_FINDINGS.length,
    );
  });

  it("gives a value for every key of a read page", () => {
    for (const { key } of GAP_FINDINGS) {
      expect(findingValue(read, key), key).not.toBeUndefined();
      expect(findingValue(read, key), key).not.toBeNull();
    }
    expect(findingValue(read, "paaHeadings")).toEqual({ matched: 3, total: 3 });
    expect(findingValue(read, "sections")).toBe(12);
    expect(findingValue(read, "authorDate")).toBe("both");
    expect(findingValue(read, "quality")).toBe(95);
    expect(findingValue(read, "images")).toBe(0);
  });

  it("gives null for a page that was not read, and for an unknown key", () => {
    const blocked = pageOf(null, { lighthouse: null, score: null, serp: null });
    for (const { key } of GAP_FINDINGS)
      expect(findingValue(blocked, key), key).toBeNull();
    expect(findingValue(read, "nope")).toBeNull();
  });

  it("describes the author and date state", () => {
    const state = (trust: object) =>
      findingValue(pageOf(signalsOf({ trust })), "authorDate");
    expect(state({ authorName: "A" })).toBe("author_only");
    expect(state({ dateModified: "2025-01-01" })).toBe("date_only");
    expect(state({})).toBe("none");
  });
});

describe("computeGaps", () => {
  const withValue = (page: StandingInput) => ({
    score: page.score,
    value: (key: string) => findingValue(page, key),
  });
  const rich = pageOf(perfectSignals);
  const poor = pageOf(signalsOf());

  it("ranks the findings by points lost", () => {
    const gaps = computeGaps([poor, rich].map(withValue));
    expect(gaps[0]).toMatchObject({
      key: "wordCount",
      area: "content",
      pointsLost: 7,
      ownPoints: 0,
      bestRivalPoints: 7,
      ownWorseThanBoth: true,
    });
    expect(gaps).toHaveLength(5);
    const lost = gaps.map((g) => g.pointsLost);
    expect(lost).toEqual([...lost].sort((a, b) => b - a));
    expect(gaps[0]!.values).toEqual([0, 1500]);
  });

  it("breaks ties by area order and then key", () => {
    const all = computeGaps([poor, rich].map(withValue), 100);
    const sevens = all
      .filter((g) => g.pointsLost === 3)
      .map((g) => `${g.area}.${g.key}`);
    expect(sevens).toEqual(
      [...sevens].sort((a, b) => {
        const order = [
          "content",
          "search",
          "headings",
          "lighthouse",
          "trust",
          "links",
        ];
        return (
          order.indexOf(a.split(".")[0]!) - order.indexOf(b.split(".")[0]!) ||
          (a < b ? -1 : 1)
        );
      }),
    );
  });

  it("flags own as worse than both only when it is", () => {
    const mid = pageOf(signalsOf({ content: { mainWordCount: 500 } }));
    const gaps = computeGaps([mid, rich, poor].map(withValue), 100);
    const word = gaps.find((g) => g.key === "wordCount")!;
    expect(word).toMatchObject({ pointsLost: 3, ownWorseThanBoth: false });
    const worse = computeGaps([poor, mid, rich].map(withValue), 100).find(
      (g) => g.key === "wordCount",
    )!;
    expect(worse.ownWorseThanBoth).toBe(true);
  });

  it("keeps findings where own is not behind out", () => {
    expect(computeGaps([rich, poor].map(withValue))).toEqual([]);
  });

  it("skips Lighthouse findings when a page has no Lighthouse area", () => {
    const noLh = pageOf(perfectSignals, {
      lighthouse: null,
      score: computeScore({ signals: perfectSignals, lighthouse: null }),
    });
    const slowOwn = pageOf(perfectSignals, {
      lighthouse: lighthouseOf({ performance: 10 }),
      score: computeScore({
        signals: perfectSignals,
        lighthouse: lighthouseOf({ performance: 10 }),
      }),
    });
    expect(
      computeGaps([slowOwn, rich].map(withValue), 100).some(
        (g) => g.area === "lighthouse",
      ),
    ).toBe(true);
    expect(
      computeGaps([slowOwn, noLh].map(withValue), 100).some(
        (g) => g.area === "lighthouse",
      ),
    ).toBe(false);
  });

  it("needs an own score and a rival score", () => {
    const none = {
      score: null as PageComparisonScore | null,
      value: () => null,
    };
    expect(computeGaps([none, withValue(rich)])).toEqual([]);
    expect(computeGaps([withValue(poor), none])).toEqual([]);
    expect(computeGaps([withValue(poor)])).toEqual([]);
  });
});
