import { describe, expect, it } from "vitest";
import type { BulkCostEstimate } from "~~/shared/utils/serp-cost-estimate";
import {
  trackingUrlKey,
  draftPatch,
  frequencyMonthlyUsd,
  groupSource,
  isDraftDirty,
  monthlyPriceParts,
  pageChoices,
  pageIdForUrl,
  targetPageHint,
  trackingCost,
} from "./keyword-tracking-draft";

const detail = {
  active: true,
  fetchFrequency: "high" as const,
  groupId: null as string | null,
  groupIsManual: false,
  targetPageUrl: "https://example.com/a" as string | null,
  lastMeasuredAt: null,
  pending: false,
};

const pages = [
  { id: "p-a", url: "https://example.com/a" },
  { id: "p-b", url: "https://www.example.com/b/" },
  { id: "p-c", url: "https://example.com/c" },
];

const range = (typicalUsd: number) => ({
  typicalUsd,
  worstCaseUsd: typicalUsd * 3,
});
const estimate = (matched = 1): BulkCostEstimate => ({
  depth: 20,
  pagesPerTask: 2,
  pricesAsOf: "2026-01-01",
  matched,
  current: range(0),
  byFrequency: { low: range(0), medium: range(0), high: range(0) },
  byFrequencyAll: { low: range(0.01), medium: range(0.02), high: range(0.05) },
  byMeasureMode: { once: range(0), be_sure: range(0) },
  reactivate: range(0),
});

describe("trackingUrlKey / pageIdForUrl", () => {
  it("ignores scheme, www, fragment and trailing slash", () => {
    expect(trackingUrlKey("http://www.Example.com/b/#x")).toBe(
      trackingUrlKey("https://example.com/b"),
    );
    expect(trackingUrlKey("https://example.com/b?x=1")).not.toBe(
      trackingUrlKey("https://example.com/b"),
    );
  });

  it("finds the page of a URL and nothing for an unknown one", () => {
    expect(pageIdForUrl(pages, "https://example.com/b")).toBe("p-b");
    expect(pageIdForUrl(pages, "https://example.com/zzz")).toBeNull();
    expect(pageIdForUrl(pages, null)).toBeNull();
  });
});

describe("groupSource", () => {
  it("tells none, rule and manual apart", () => {
    expect(groupSource(detail)).toBe("none");
    expect(groupSource({ ...detail, groupId: "g" })).toBe("rule");
    expect(groupSource({ ...detail, groupId: "g", groupIsManual: true })).toBe(
      "manual",
    );
  });
});

describe("draftPatch", () => {
  it("is empty for an untouched or reverted draft", () => {
    expect(draftPatch(detail, {}, pages)).toEqual({});
    expect(
      draftPatch(
        detail,
        {
          active: true,
          fetchFrequency: "high",
          targetPageId: "p-a",
          groupId: null,
        },
        pages,
      ),
    ).toEqual({});
    expect(isDraftDirty({})).toBe(false);
  });

  it("carries only the changed fields", () => {
    const patch = draftPatch(
      detail,
      { active: false, fetchFrequency: "high", targetPageId: "p-c" },
      pages,
    );
    expect(patch).toEqual({ active: false, targetPageId: "p-c" });
    expect(isDraftDirty(patch)).toBe(true);
  });

  it("clears the target page", () => {
    expect(draftPatch(detail, { targetPageId: null }, pages)).toEqual({
      targetPageId: null,
    });
    expect(
      draftPatch(
        { ...detail, targetPageUrl: null },
        { targetPageId: null },
        pages,
      ),
    ).toEqual({});
  });

  it("treats a rule group as changed only by a pick", () => {
    const ruled = { ...detail, groupId: "g1" };
    expect(draftPatch(ruled, { groupId: null }, pages)).toEqual({});
    expect(draftPatch(ruled, { groupId: "g1" }, pages)).toEqual({
      groupId: "g1",
    });
    expect(draftPatch(ruled, { groupId: "g2" }, pages)).toEqual({
      groupId: "g2",
    });
  });

  it("hands a manual group back to the rules with null", () => {
    const manual = { ...detail, groupId: "g1", groupIsManual: true };
    expect(draftPatch(manual, { groupId: "g1" }, pages)).toEqual({});
    expect(draftPatch(manual, { groupId: null }, pages)).toEqual({
      groupId: null,
    });
  });
});

describe("targetPageHint", () => {
  const rankings = [
    { url: "https://example.com/b", rank: 6 },
    { url: "https://example.com/a", rank: 18 },
  ];

  it("says nothing was measured without a SERP", () => {
    expect(targetPageHint("https://example.com/a", null)).toEqual({
      kind: "never-measured",
    });
    expect(targetPageHint(null, null)).toEqual({ kind: "never-measured" });
  });

  it("explains the missing target page", () => {
    expect(targetPageHint(null, rankings)).toEqual({ kind: "none" });
  });

  it("reports the rank of the best own URL", () => {
    expect(targetPageHint("https://www.example.com/b/", rankings)).toEqual({
      kind: "best",
      rank: 6,
    });
  });

  it("warns when a better own URL ranks", () => {
    expect(targetPageHint("https://example.com/a", rankings)).toEqual({
      kind: "lower",
      rank: 18,
      betterUrl: "https://example.com/b",
      betterRank: 6,
    });
  });

  it("warns when the target does not rank, naming the best URL if any", () => {
    expect(targetPageHint("https://example.com/c", rankings)).toEqual({
      kind: "absent",
      betterUrl: "https://example.com/b",
      betterRank: 6,
    });
    expect(targetPageHint("https://example.com/c", [])).toEqual({
      kind: "absent",
      betterUrl: null,
      betterRank: null,
    });
  });
});

describe("pageChoices", () => {
  const rankings = [
    { url: "https://example.com/b", rank: 6 },
    { url: "https://example.com/unknown", rank: 9 },
    { url: "https://example.com/a", rank: 18 },
  ];

  it("lists ranking pages first with their rank and skips unknown URLs", () => {
    const { ranking, others } = pageChoices(pages, rankings, "");
    expect(ranking).toEqual([
      { id: "p-b", url: "https://www.example.com/b/", rank: 6 },
      { id: "p-a", url: "https://example.com/a", rank: 18 },
    ]);
    expect(others).toEqual([
      { id: "p-c", url: "https://example.com/c", rank: null },
    ]);
  });

  it("filters both sections by the query", () => {
    const { ranking, others } = pageChoices(pages, rankings, " /C");
    expect(ranking).toEqual([]);
    expect(others.map((page) => page.id)).toEqual(["p-c"]);
  });
});

describe("trackingCost", () => {
  it("shows the price of the chosen cadence", () => {
    expect(trackingCost(detail, {}, estimate())).toEqual({
      kind: "active",
      typical: 0.05,
      worstCase: expect.closeTo(0.15, 6),
      was: null,
    });
  });

  it("adds the earlier price when the cadence changes", () => {
    expect(
      trackingCost(detail, { fetchFrequency: "medium" }, estimate()),
    ).toMatchObject({ kind: "active", typical: 0.02, was: 0.05 });
  });

  it("says paused with the earlier price", () => {
    expect(trackingCost(detail, { active: false }, estimate())).toEqual({
      kind: "paused",
      was: 0.05,
    });
  });

  it("omits the earlier price when it was paused already", () => {
    const paused = { ...detail, active: false };
    expect(trackingCost(paused, {}, estimate())).toEqual({
      kind: "paused",
      was: null,
    });
  });

  it("prices a reactivated keyword without an earlier price", () => {
    const paused = { ...detail, active: false };
    expect(
      trackingCost(paused, { active: true, fetchFrequency: "low" }, estimate()),
    ).toMatchObject({ kind: "active", typical: 0.01, was: null });
  });

  it("shows no price without a usable estimate", () => {
    expect(trackingCost(detail, {}, null)).toEqual({ kind: "unknown" });
    expect(trackingCost(detail, {}, estimate(0))).toEqual({ kind: "unknown" });
    expect(trackingCost(detail, { active: false }, null)).toEqual({
      kind: "paused",
      was: null,
    });
  });
});

describe("frequencyMonthlyUsd", () => {
  it("reads the cadence price, null without an estimate", () => {
    expect(frequencyMonthlyUsd(estimate(), "medium")).toBe(0.02);
    expect(frequencyMonthlyUsd(null, "medium")).toBeNull();
    expect(frequencyMonthlyUsd(estimate(0), "medium")).toBeNull();
  });
});

describe("monthlyPriceParts", () => {
  it("rounds to cents and calls anything below half a cent 'under'", () => {
    expect(monthlyPriceParts(0.0456, "de")).toEqual({
      under: false,
      amount: expect.stringMatching(/^0,05\s\$$/),
    });
    expect(monthlyPriceParts(0.0049, "de")).toEqual({
      under: true,
      amount: expect.stringMatching(/^0,01\s\$$/),
    });
    expect(monthlyPriceParts(0.0049, "en").amount).toBe("$0.01");
  });
});
