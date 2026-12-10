import { describe, expect, it } from "vitest";

import {
  applyAccountTrackingPatch,
  EMPTY_ACCOUNT_TRACKING_DEFAULTS,
  evaluateSerpBudget,
  MAX_MONTHLY_BUDGET_USD,
  normalizeStoredAccountTracking,
  parseAccountTrackingPatch,
  parseLanguageCode,
  parseMonthlyBudgetUsd,
  roundToCents,
} from "../account-tracking";

describe("parseMonthlyBudgetUsd", () => {
  it("accepts null as no limit and zero as a real limit", () => {
    expect(parseMonthlyBudgetUsd(null)).toEqual({ ok: true, value: null });
    expect(parseMonthlyBudgetUsd(0)).toEqual({ ok: true, value: 0 });
  });

  it("rounds to cents", () => {
    expect(parseMonthlyBudgetUsd(12.345)).toEqual({ ok: true, value: 12.35 });
    expect(parseMonthlyBudgetUsd(0.1 + 0.2)).toEqual({ ok: true, value: 0.3 });
    expect(roundToCents(1.005)).toBe(1.01);
  });

  it.each([
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    "10",
    undefined,
    MAX_MONTHLY_BUDGET_USD + 1,
  ])("rejects %s", (value) => {
    expect(parseMonthlyBudgetUsd(value).ok).toBe(false);
  });

  it("accepts the upper bound", () => {
    expect(parseMonthlyBudgetUsd(MAX_MONTHLY_BUDGET_USD).ok).toBe(true);
  });
});

describe("parseLanguageCode", () => {
  it("trims, and clears on empty", () => {
    expect(parseLanguageCode(" de ")).toEqual({ ok: true, value: "de" });
    expect(parseLanguageCode("  ")).toEqual({ ok: true, value: null });
    expect(parseLanguageCode(null)).toEqual({ ok: true, value: null });
  });

  it("rejects non-strings and junk", () => {
    expect(parseLanguageCode(5).ok).toBe(false);
    expect(parseLanguageCode("d e!").ok).toBe(false);
  });
});

describe("parseAccountTrackingPatch", () => {
  it("treats a missing body as an empty patch", () => {
    expect(parseAccountTrackingPatch(undefined)).toEqual({
      ok: true,
      value: {},
    });
  });

  it("parses a full patch", () => {
    const result = parseAccountTrackingPatch({
      monthlyBudgetUsd: 25,
      defaults: {
        locationCode: 2840,
        languageCode: "en",
        device: "mobile",
        fetchFrequency: "low",
      },
    });
    expect(result).toEqual({
      ok: true,
      value: {
        monthlyBudgetUsd: 25,
        defaults: {
          locationCode: 2840,
          languageCode: "en",
          device: "mobile",
          fetchFrequency: "low",
        },
      },
    });
  });

  it("keeps null as an explicit clear", () => {
    const result = parseAccountTrackingPatch({
      monthlyBudgetUsd: null,
      defaults: { device: null },
    });
    expect(result).toEqual({
      ok: true,
      value: { monthlyBudgetUsd: null, defaults: { device: null } },
    });
  });

  it.each([
    { monthlyBudgetUsd: "5" },
    { defaults: { locationCode: "2840" } },
    { defaults: { locationCode: 1.5 } },
    { defaults: { device: "tablet" } },
    { defaults: { fetchFrequency: "daily" } },
    { defaults: { nope: 1 } },
    { defaults: [] },
    { other: 1 },
  ])("rejects %j", (body) => {
    expect(parseAccountTrackingPatch(body).ok).toBe(false);
  });

  it("rejects a non-object body", () => {
    expect(parseAccountTrackingPatch("x").ok).toBe(false);
    expect(parseAccountTrackingPatch([]).ok).toBe(false);
  });
});

describe("applyAccountTrackingPatch", () => {
  const current = {
    monthlyBudgetUsd: 10,
    defaults: {
      locationCode: 2276,
      languageCode: "de",
      device: null,
      fetchFrequency: "medium" as const,
    },
  };

  it("leaves absent keys alone and applies present ones", () => {
    expect(
      applyAccountTrackingPatch(current, {
        defaults: { languageCode: null, device: "mobile" },
      }),
    ).toEqual({
      monthlyBudgetUsd: 10,
      defaults: {
        locationCode: 2276,
        languageCode: null,
        device: "mobile",
        fetchFrequency: "medium",
      },
    });
  });

  it("clears the budget with null", () => {
    expect(
      applyAccountTrackingPatch(current, { monthlyBudgetUsd: null })
        .monthlyBudgetUsd,
    ).toBeNull();
  });
});

describe("normalizeStoredAccountTracking", () => {
  it("returns empty settings for nothing stored", () => {
    expect(normalizeStoredAccountTracking(undefined)).toEqual({
      monthlyBudgetUsd: null,
      defaults: EMPTY_ACCOUNT_TRACKING_DEFAULTS,
    });
  });

  it("drops invalid fields but keeps valid ones", () => {
    expect(
      normalizeStoredAccountTracking({
        monthlyBudgetUsd: -4,
        defaults: { locationCode: 2276, device: "tablet", languageCode: "de" },
      }),
    ).toEqual({
      monthlyBudgetUsd: null,
      defaults: {
        locationCode: 2276,
        languageCode: "de",
        device: null,
        fetchFrequency: null,
      },
    });
  });
});

describe("evaluateSerpBudget", () => {
  it("blocks a raise that lands above the limit", () => {
    expect(evaluateSerpBudget(10, 8, 11).exceeds).toBe(true);
  });

  it("allows a raise that stays at or below the limit", () => {
    expect(evaluateSerpBudget(10, 8, 10).exceeds).toBe(false);
  });

  it("allows a change that lowers or keeps the cost while over budget", () => {
    expect(evaluateSerpBudget(10, 15, 12).exceeds).toBe(false);
    expect(evaluateSerpBudget(10, 15, 15).exceeds).toBe(false);
  });

  it("ignores floating-point noise", () => {
    expect(evaluateSerpBudget(10, 10, 10 + 1e-9).exceeds).toBe(false);
  });
});
