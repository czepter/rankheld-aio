import { describe, expect, it, vi } from "vitest";

import type { ResolvedSearch } from "../keyword-research-input";
import type {
  Assembly,
  Outcome,
  SeedAssembly,
} from "../keyword-research-pipeline";

// Pricing is pure; the calls behind it would open a database.
vi.mock("#server/services/provider/calls/keyword-research", () => ({}));

const { priceAssembly } = await import("../keyword-research-pipeline");

const search = {
  limit: 150,
  clickstream: false,
  seeds: ["a", "b"],
  market: { coverage: "full" },
} as ResolvedSearch;

const toBuy = (usd: number): Outcome<unknown> => ({
  kind: "missing",
  estimate: {
    expectedUsd: usd,
    maxUsd: usd,
    units: 1,
    assumptions: [],
    cached: false,
  },
  blocked: false,
});

const seed = (name: string, over: Partial<SeedAssembly>): SeedAssembly => ({
  seed: name,
  rows: [],
  requested: 150,
  outcomes: [],
  lists: [],
  local: null,
  relatedPossible: false,
  primaryComplete: false,
  complete: false,
  ...over,
});

describe("priceAssembly breakdown", () => {
  it("adds up to the totals and counts a shared local call once", () => {
    const shared = [toBuy(0.09) as never];
    const local = (unknownKeywordCount: number | null) => ({
      outcomes: unknownKeywordCount === null ? shared : [],
      byKeyword: new Map(),
      unknownKeywordCount,
      batchSeeds: [],
    });
    const assembly: Assembly = {
      seeds: [
        seed("a", {
          outcomes: [toBuy(0.021), toBuy(0.021)],
          lists: ["phrase", "ideas"],
          relatedPossible: true,
          local: local(null),
        }),
        seed("b", {
          outcomes: [toBuy(0.021)],
          lists: ["phrase"],
          local: local(151),
        }),
      ],
      overview: { outcome: toBuy(0.012), byKeyword: new Map() },
      localBatches: [],
    };

    const price = priceAssembly(search, assembly);

    // One local call of the stored batch, one for the keywords still unknown.
    expect(price.breakdown.map((row) => [row.kind, row.units])).toEqual([
      ["seed", 2],
      ["seed", 1],
      ["overview", 1],
      ["local", 2],
    ]);
    for (const key of ["units", "expectedUsd", "maxUsd"] as const) {
      const sum = price.breakdown.reduce((total, row) => total + row[key]!, 0);
      expect(sum).toBeCloseTo(price[key], 9);
    }
    expect(price.units).toBe(6);
    expect(price.expectedUsd).toBeCloseTo(0.063 + 0.012 + 0.18, 9);
    expect(price.maxUsd).toBeGreaterThan(price.expectedUsd);
  });
});
