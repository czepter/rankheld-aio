import { describe, expect, it } from "vitest";

import type { StepFacts } from "../types";
import { STEP_DEFINITIONS, queryTokens } from "../steps";

type Ok = Extract<StepFacts["audit"], { status: "ok" }>;

const audit = (overrides: Partial<Ok> = {}): Ok => ({
  status: "ok",
  runDate: "2026-12-01",
  checks: new Set(),
  values: {},
  title: "Schuhe kaufen",
  titleLength: 13,
  h1Texts: [],
  inboundLinks: 8,
  wordCount: 900,
  linkSuggestions: [],
  ...overrides,
});

const facts = (overrides: Partial<StepFacts> = {}): StepFacts => ({
  today: "2026-12-10",
  pageUrl: "https://example.com/a",
  topQuery: "schuhe kaufen",
  serp: { status: "tracked" } as StepFacts["serp"],
  audit: audit(),
  cwv: { status: "none" } as StepFacts["cwv"],
  nextAuditDate: "2026-12-15",
  ...overrides,
});

const step = (key: string) => {
  const found = STEP_DEFINITIONS.find((definition) => definition.key === key);
  if (!found) throw new Error(key);
  return found;
};

describe("queryTokens", () => {
  it("lowercases, drops short words and stop words, removes duplicates", () => {
    expect(queryTokens("Die Schuhe und Schuhe für Köln, 2 Paar")).toEqual([
      "schuhe",
      "köln",
      "paar",
    ]);
    expect(queryTokens("to be")).toEqual([]);
  });
});

describe("step definitions", () => {
  it("keeps the display order", () => {
    expect(STEP_DEFINITIONS.map((definition) => definition.key)).toEqual([
      "track-top-query",
      "query-in-title",
      "shorten-title",
      "write-meta-description",
      "more-internal-links",
      "expand-content",
      "add-alt-texts",
      "fix-lcp",
      "fix-inp",
      "fix-cls",
    ]);
  });

  describe("track-top-query", () => {
    it("cannot judge without a query or SERP data", () => {
      expect(
        step("track-top-query").evaluate(facts({ topQuery: null })),
      ).toBeNull();
      expect(
        step("track-top-query").evaluate(facts({ serp: null })),
      ).toBeNull();
    });
    it("applies while the query is untracked", () => {
      const untracked = facts({
        serp: { status: "untracked" } as StepFacts["serp"],
      });
      expect(step("track-top-query").evaluate(untracked)).toMatchObject({
        applies: true,
        params: { query: "schuhe kaufen" },
      });
      expect(step("track-top-query").evaluate(facts())?.applies).toBe(false);
    });
  });

  describe("query-in-title", () => {
    it("is not judged without a read of the page", () => {
      expect(
        step("query-in-title").evaluate(facts({ audit: { status: "none" } })),
      ).toBeNull();
    });
    it("is done when every word is in the title or an H1", () => {
      expect(step("query-in-title").evaluate(facts())?.applies).toBe(false);
      const inH1 = facts({
        audit: audit({ title: "Shop", h1Texts: ["Schuhe kaufen"] }),
      });
      expect(step("query-in-title").evaluate(inH1)?.applies).toBe(false);
    });
    it("names the missing words", () => {
      const result = step("query-in-title").evaluate(
        facts({ audit: audit({ title: "Schuhe" }) }),
      );
      expect(result).toMatchObject({
        applies: true,
        params: { missing: "kaufen", title: "Schuhe" },
      });
      expect(result?.evidenceDate).toBe("2026-12-01");
    });
  });

  describe.each([
    ["shorten-title", "title-too-long"],
    ["write-meta-description", "missing-meta-description"],
    ["write-meta-description", "meta-description-too-short"],
    ["expand-content", "thin-content"],
    ["add-alt-texts", "images-missing-alt"],
  ])("%s on %s", (key, check) => {
    it("applies with the finding and is done without", () => {
      const withFinding = step(key).evaluate(
        facts({ audit: audit({ checks: new Set([check]) }) }),
      );
      expect(withFinding?.applies).toBe(true);
      expect(withFinding?.nextCheck).toEqual({
        kind: "audit",
        date: "2026-12-15",
      });
      const without = step(key).evaluate(facts());
      expect(without?.applies).toBe(false);
      expect(without?.evidenceDate).toBe("2026-12-01");
    });
    it("is not judged when the page was not read", () => {
      expect(
        step(key).evaluate(facts({ audit: { status: "none" } })),
      ).toBeNull();
      expect(
        step(key).evaluate(
          facts({ audit: { status: "not_fetched", runDate: "2026-12-01" } }),
        ),
      ).toBeNull();
    });
  });

  it("passes the missing-description reason and the alt counts", () => {
    const meta = step("write-meta-description").evaluate(
      facts({
        audit: audit({ checks: new Set(["meta-description-too-short"]) }),
      }),
    );
    expect(meta?.params).toEqual({ reason: "too-short" });
    const alt = step("add-alt-texts").evaluate(
      facts({
        audit: audit({
          checks: new Set(["images-missing-alt"]),
          values: { "images-missing-alt": { missing: 3, total: 10 } },
        }),
      }),
    );
    expect(alt?.params).toEqual({ missing: 3, count: 3, total: 10 });
  });

  describe("more-internal-links", () => {
    it("applies below five distinct linking pages", () => {
      const four = step("more-internal-links").evaluate(
        facts({
          audit: audit({
            inboundLinks: 4,
            linkSuggestions: ["a", "b", "c", "d"],
          }),
        }),
      );
      expect(four).toMatchObject({
        applies: true,
        suggestions: ["a", "b", "c"],
      });
      const five = step("more-internal-links").evaluate(
        facts({ audit: audit({ inboundLinks: 5, linkSuggestions: ["a"] }) }),
      );
      expect(five).toMatchObject({ applies: false, suggestions: [] });
    });
  });

  describe("core web vitals steps", () => {
    const cwv = (status: "good" | "needs-improvement" | "poor") =>
      ({
        status: "ok",
        measuredAt: "2026-12-05T10:00:00Z",
        lcp: { value: 3000, status },
        inp: null,
        cls: { value: 0.05, status: "good" },
      }) as unknown as StepFacts["cwv"];

    it("applies unless the metric is good", () => {
      expect(
        step("fix-lcp").evaluate(facts({ cwv: cwv("poor") }))?.applies,
      ).toBe(true);
      expect(
        step("fix-lcp").evaluate(facts({ cwv: cwv("needs-improvement") }))
          ?.applies,
      ).toBe(true);
      const good = step("fix-lcp").evaluate(facts({ cwv: cwv("good") }));
      expect(good).toMatchObject({
        applies: false,
        evidenceDate: "2026-12-05",
      });
    });
    it("is not judged without a run or a value", () => {
      expect(step("fix-lcp").evaluate(facts())).toBeNull();
      expect(step("fix-inp").evaluate(facts({ cwv: cwv("poor") }))).toBeNull();
    });
  });
});
