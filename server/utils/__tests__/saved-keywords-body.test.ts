import { describe, expect, it } from "vitest";

import { saveKeywordsBodySchema } from "../saved-keywords-body";

const accepts = (from: Record<string, unknown>) =>
  saveKeywordsBodySchema.safeParse({ from, keywords: ["a"] }).success;

describe("saveKeywordsBodySchema", () => {
  it("accepts every source of a save", () => {
    expect(accepts({ kind: "research", searchCuid: "s1", seed: "a" })).toBe(
      true,
    );
    expect(
      accepts({
        kind: "domain",
        target: "example.org",
        locationCode: 2276,
        languageCode: "de",
        sort: { key: "volume", dir: "desc" },
        filters: { volume: { min: 10 } },
        pageSize: 100,
        pages: [1, 2],
      }),
    ).toBe(true);
    expect(accepts({ kind: "competitor", searchCuid: "s1" })).toBe(true);
  });

  it("refuses numbers sent along and an unknown source", () => {
    expect(accepts({ kind: "competitor", searchCuid: "s1", volume: 9 })).toBe(
      false,
    );
    expect(accepts({ kind: "domain", target: "example.org" })).toBe(false);
    expect(accepts({ kind: "backlinks", searchCuid: "s1" })).toBe(false);
  });
});
