import { describe, expect, it } from "vitest";

import {
  chooseValueBasis,
  OPPORTUNITY_WEIGHTS,
  percentileLookup,
  percentileOf,
  reachabilityOf,
  scoreOpportunities,
  valueMissingReasonOf,
  valueRawOf,
  type OpportunityCandidate,
} from "../opportunity-score";

const candidate = (
  pageUrl: string,
  demandImpressions: number,
  avgPosition: number,
  landing: OpportunityCandidate["landing"],
): OpportunityCandidate => ({
  pageUrl,
  demandImpressions,
  avgPosition,
  candidateQueries: 1,
  landing,
});

const events = (keyEvents: number, sessions = 100) => ({
  sessions,
  engagedSessions: sessions / 2,
  keyEvents,
});

describe("reachabilityOf", () => {
  it("is 1 at position 4 and 4/68 ≈ 0.06 at position 20", () => {
    expect(reachabilityOf(4)).toBe(1);
    expect(reachabilityOf(20)).toBeCloseTo(1 / 17, 10);
    expect(reachabilityOf(12)).toBeCloseTo(9 / 17, 10);
  });
});

describe("percentileOf", () => {
  it("counts values below plus half of the equal ones", () => {
    expect(percentileOf(1000, [1000, 500, 500])).toBeCloseTo(2.5 / 3, 10);
    expect(percentileOf(500, [1000, 500, 500])).toBeCloseTo(1 / 3, 10);
  });

  it("gives a single value 0.5", () => {
    expect(percentileOf(7, [7])).toBe(0.5);
  });
});

describe("scoreOpportunities", () => {
  const pages = [
    candidate("https://example.com/a", 1000, 12, events(0)),
    candidate("https://example.com/b", 500, 4, events(10)),
    candidate("https://example.com/c", 500, 20, null),
  ];

  it("reproduces the worked example of the spec", () => {
    const scored = scoreOpportunities(pages, { valueBasis: "key_events" });
    const byUrl = Object.fromEntries(scored.map((row) => [row.pageUrl, row]));
    const a = byUrl["https://example.com/a"]!;
    const b = byUrl["https://example.com/b"]!;
    const c = byUrl["https://example.com/c"]!;

    expect(a.demandPct).toBeCloseTo(0.833, 3);
    expect(b.demandPct).toBeCloseTo(0.333, 3);
    expect(c.demandPct).toBeCloseTo(0.333, 3);

    expect(a.valuePct).toBeCloseTo(0.25, 10);
    expect(b.valuePct).toBeCloseTo(0.75, 10);
    expect(c.valuePct).toBeNull();

    expect(a.reachPct).toBeCloseTo(0.5, 10);
    expect(b.reachPct).toBeCloseTo(0.833, 3);
    expect(c.reachPct).toBeCloseTo(0.167, 3);

    expect([a.score, b.score, c.score]).toEqual([59, 56, 20]);
    expect(c.valueMissing).toBe(true);
    expect(a.valueMissing).toBe(false);
  });

  it("orders by score, then demand, then URL, whatever the input order", () => {
    const forward = scoreOpportunities(pages, { valueBasis: "key_events" });
    const backward = scoreOpportunities([...pages].reverse(), {
      valueBasis: "key_events",
    });
    expect(forward.map((row) => row.pageUrl)).toEqual([
      "https://example.com/a",
      "https://example.com/b",
      "https://example.com/c",
    ]);
    expect(backward).toEqual(forward);
  });

  it("gives identical raw values identical percentiles and scores, ordered by URL", () => {
    const scored = scoreOpportunities(
      [
        candidate("https://example.com/z", 300, 8, events(5)),
        candidate("https://example.com/m", 300, 8, events(5)),
      ],
      { valueBasis: "key_events" },
    );
    expect(scored[0]!.pageUrl).toBe("https://example.com/m");
    expect(scored[0]!.score).toBe(scored[1]!.score);
    expect(scored[0]!.demandPct).toBe(scored[1]!.demandPct);
    expect(scored[0]!.valuePct).toBe(scored[1]!.valuePct);
    expect(scored[0]!.reachPct).toBe(scored[1]!.reachPct);
  });

  it("scores a single candidate 50", () => {
    const [only] = scoreOpportunities(
      [candidate("https://example.com/only", 40, 9, events(3))],
      { valueBasis: "key_events" },
    );
    expect(only!.score).toBe(50);
    expect(only!.demandPct).toBe(0.5);
  });

  it("does not let a page without a value shift the percentiles of the others", () => {
    const withMissing = scoreOpportunities(
      [
        candidate("https://example.com/a", 100, 10, events(2)),
        candidate("https://example.com/b", 100, 10, events(8)),
        candidate("https://example.com/none", 100, 10, null),
      ],
      { valueBasis: "key_events" },
    );
    const valueOf = (url: string) =>
      withMissing.find((row) => row.pageUrl === url)!.valuePct;
    expect(valueOf("https://example.com/a")).toBe(0.25);
    expect(valueOf("https://example.com/b")).toBe(0.75);
  });

  it("scores an empty list as empty", () => {
    expect(scoreOpportunities([], { valueBasis: "key_events" })).toEqual([]);
  });

  it("uses the engagement rate in the fallback and needs 10 sessions for it", () => {
    const scored = scoreOpportunities(
      [
        candidate("https://example.com/a", 100, 10, {
          sessions: 100,
          engagedSessions: 80,
          keyEvents: 0,
        }),
        candidate("https://example.com/b", 100, 10, {
          sessions: 100,
          engagedSessions: 20,
          keyEvents: 0,
        }),
        candidate("https://example.com/few", 100, 10, {
          sessions: 9,
          engagedSessions: 9,
          keyEvents: 0,
        }),
      ],
      { valueBasis: "engagement_rate" },
    );
    const byUrl = Object.fromEntries(scored.map((row) => [row.pageUrl, row]));
    expect(byUrl["https://example.com/a"]!.valueRaw).toBeCloseTo(0.8);
    expect(byUrl["https://example.com/b"]!.valueRaw).toBeCloseTo(0.2);
    expect(byUrl["https://example.com/few"]!.valueRaw).toBeNull();
    expect(byUrl["https://example.com/few"]!.valueMissing).toBe(true);
  });

  it("keeps the weights at 1", () => {
    const { demand, value, reach } = OPPORTUNITY_WEIGHTS;
    expect(demand + value + reach).toBeCloseTo(1, 10);
  });
});

describe("chooseValueBasis", () => {
  it("falls back to the engagement rate only without any key event", () => {
    expect(chooseValueBasis(0)).toBe("engagement_rate");
    expect(chooseValueBasis(1)).toBe("key_events");
  });
});

describe("valueRawOf", () => {
  it("is null without a landing row and a zero count for a page without events", () => {
    expect(valueRawOf(null, "key_events")).toBeNull();
    expect(valueRawOf(events(0), "key_events")).toBe(0);
  });
});

describe("valueMissingReasonOf", () => {
  it("tells a missing landing page from too few sessions", () => {
    expect(valueMissingReasonOf(null, "key_events")).toBe("no_landing_page");
    expect(valueMissingReasonOf(null, "engagement_rate")).toBe(
      "no_landing_page",
    );
    expect(
      valueMissingReasonOf(
        { sessions: 9, engagedSessions: 9, keyEvents: 0 },
        "engagement_rate",
      ),
    ).toBe("too_few_sessions");
    expect(
      valueMissingReasonOf(
        { sessions: 9, engagedSessions: 9, keyEvents: 0 },
        "key_events",
      ),
    ).toBeNull();
  });

  it("is set on scored pages exactly when the value is missing", () => {
    const [a, b] = scoreOpportunities(
      [
        candidate("https://example.com/a", 10, 8, events(1)),
        candidate("https://example.com/b", 10, 8, null),
      ],
      { valueBasis: "key_events" },
    );
    expect(a!.valueMissingReason).toBeNull();
    expect(b!.valueMissingReason).toBe("no_landing_page");
  });
});

describe("percentileLookup", () => {
  it("matches percentileOf for every value, ties included", () => {
    const population = [5, 1, 5, 3, 9, 1, 1, 7, 0, 0.5];
    const lookup = percentileLookup(population);
    for (const value of population) {
      expect(lookup.get(value)).toBeCloseTo(
        percentileOf(value, population),
        12,
      );
    }
  });

  it("scores 50,000 candidates in well under two seconds", () => {
    const candidates = Array.from({ length: 50_000 }, (_, index) =>
      candidate(
        `https://example.com/page-${index}`,
        10 + (index % 997),
        4 + (index % 1600) / 100,
        index % 3 === 0 ? null : events(index % 41),
      ),
    );
    const started = performance.now();
    const scored = scoreOpportunities(candidates, { valueBasis: "key_events" });
    const elapsed = performance.now() - started;

    expect(scored).toHaveLength(50_000);
    // The quadratic version needed ~90 s here; this is a generous bound.
    expect(elapsed).toBeLessThan(2000);
  });
});
