import { describe, expect, it } from "vitest";
import {
  budgetExceededFromError,
  clearTrackingDefaultsPatch,
  effectiveTrackingDefaults,
  meterShare,
  parseBudgetInput,
  SYSTEM_TRACKING_DEFAULTS,
  trackingDefaultsPatch,
} from "./account-tracking";

const empty = {
  locationCode: null,
  languageCode: null,
  device: null,
  fetchFrequency: null,
};

describe("effectiveTrackingDefaults", () => {
  it("shows the system default for every value the account has not set", () => {
    expect(effectiveTrackingDefaults(empty)).toEqual(SYSTEM_TRACKING_DEFAULTS);
    expect(effectiveTrackingDefaults(null)).toEqual(SYSTEM_TRACKING_DEFAULTS);
  });

  it("prefers the account's own values", () => {
    expect(
      effectiveTrackingDefaults({
        ...empty,
        device: "mobile",
        fetchFrequency: "high",
      }),
    ).toMatchObject({ device: "mobile", fetchFrequency: "high" });
  });
});

describe("trackingDefaultsPatch", () => {
  const initial = effectiveTrackingDefaults(empty);

  it("sends nothing when nothing changed", () => {
    expect(trackingDefaultsPatch(initial, { ...initial })).toEqual({});
  });

  it("sends only the keys that changed", () => {
    expect(
      trackingDefaultsPatch(initial, { ...initial, fetchFrequency: "high" }),
    ).toEqual({ defaults: { fetchFrequency: "high" } });
  });
});

describe("clearTrackingDefaultsPatch", () => {
  it("sends null for every stored default and leaves the budget alone", () => {
    expect(
      clearTrackingDefaultsPatch({
        ...empty,
        device: "mobile",
        fetchFrequency: "low",
      }),
    ).toEqual({ defaults: { device: null, fetchFrequency: null } });
  });

  it("is empty when nothing is stored", () => {
    expect(clearTrackingDefaultsPatch(empty)).toEqual({});
    expect(clearTrackingDefaultsPatch(undefined)).toEqual({});
  });
});

describe("parseBudgetInput", () => {
  it("treats an empty field as no limit", () => {
    expect(parseBudgetInput("  ")).toEqual({ ok: true, value: null });
  });

  it("accepts a comma as decimal separator and rounds to cents", () => {
    expect(parseBudgetInput("25,7")).toEqual({ ok: true, value: 25.7 });
    expect(parseBudgetInput("10.005")).toMatchObject({ ok: true });
  });

  it("accepts zero, which blocks every raise", () => {
    expect(parseBudgetInput("0")).toEqual({ ok: true, value: 0 });
  });

  it("rejects negatives, text and amounts above the cap", () => {
    for (const raw of ["-5", "abc", "1000001"]) {
      expect(parseBudgetInput(raw)).toEqual({ ok: false, reason: "invalid" });
    }
  });
});

describe("budgetExceededFromError", () => {
  const facts = {
    code: "serp_budget_exceeded",
    limitUsd: 10,
    forecastBeforeUsd: 9,
    forecastAfterUsd: 12,
  };

  it("reads the facts out of an h3 error body", () => {
    expect(
      budgetExceededFromError({ statusCode: 409, data: { data: facts } }),
    ).toEqual({ limitUsd: 10, forecastBeforeUsd: 9, forecastAfterUsd: 12 });
  });

  it("ignores other errors", () => {
    expect(budgetExceededFromError(new Error("x"))).toBeNull();
    expect(
      budgetExceededFromError({ data: { data: { code: "other" } } }),
    ).toBeNull();
    expect(budgetExceededFromError(null)).toBeNull();
  });
});

describe("meterShare", () => {
  it("is a fraction between 0 and 1", () => {
    expect(meterShare(5, 20)).toBe(0.25);
    expect(meterShare(30, 20)).toBe(1);
    expect(meterShare(5, 0)).toBe(0);
    expect(meterShare(0, 10)).toBe(0);
  });
});
