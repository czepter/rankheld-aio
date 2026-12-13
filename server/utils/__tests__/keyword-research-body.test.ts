import { describe, expect, it } from "vitest";

import {
  keywordResearchBodySchema,
  keywordResearchRunBodySchema,
} from "../keyword-research-body";

describe("keyword research request bodies", () => {
  it("takes seeds as text or as a list", () => {
    expect(keywordResearchBodySchema.safeParse({ seeds: "a\nb" }).success).toBe(true);
    expect(keywordResearchBodySchema.safeParse({ seeds: ["a", "b"] }).success).toBe(true);
    expect(keywordResearchBodySchema.safeParse({}).success).toBe(false);
  });

  it("refuses unknown fields and sources", () => {
    expect(keywordResearchBodySchema.safeParse({ seeds: "a", extra: 1 }).success).toBe(false);
    expect(keywordResearchBodySchema.safeParse({ seeds: "a", source: "magic" }).success).toBe(false);
  });

  it("leaves the number of rows and seeds to the service", () => {
    expect(keywordResearchBodySchema.safeParse({ seeds: "a", limit: 200 }).success).toBe(true);
    expect(keywordResearchBodySchema.safeParse({ seeds: Array(6).fill("a") }).success).toBe(true);
  });

  it("refuses a location code above a Postgres integer (N10)", () => {
    expect(keywordResearchBodySchema.safeParse({ seeds: "a", locationCode: 2_147_483_647 }).success).toBe(true);
    expect(keywordResearchBodySchema.safeParse({ seeds: "a", locationCode: 2_147_483_648 }).success).toBe(false);
  });

  it("accepts maxCostUsd on a run only, and not a negative one", () => {
    expect(keywordResearchRunBodySchema.safeParse({ seeds: "a", maxCostUsd: 0.5 }).success).toBe(true);
    expect(keywordResearchRunBodySchema.safeParse({ seeds: "a", maxCostUsd: -1 }).success).toBe(false);
    expect(keywordResearchBodySchema.safeParse({ seeds: "a", maxCostUsd: 0.5 }).success).toBe(false);
  });
});
