import { describe, expect, it } from "vitest";

import {
  ZERO_COST_ESTIMATE,
  roundLedgerUsd,
  toCostEstimate,
} from "../cost-estimate";
import { PROVIDER_FEATURES, isProviderFeatureKey } from "../provider-features";

describe("toCostEstimate", () => {
  it("maps the range onto the shared shape", () => {
    expect(
      toCostEstimate(
        { typicalUsd: 0.1, worstCaseUsd: 0.3 },
        5,
        [{ key: "depth", params: { depth: 20 } }],
        "2026-12-11",
      ),
    ).toEqual({
      expectedUsd: 0.1,
      maxUsd: 0.3,
      units: 5,
      assumptions: [{ key: "depth", params: { depth: 20 } }],
      pricesAsOf: "2026-12-11",
    });
  });

  it("leaves pricesAsOf out when none is given", () => {
    expect(
      toCostEstimate({ typicalUsd: 0, worstCaseUsd: 0 }, 0),
    ).not.toHaveProperty("pricesAsOf");
  });

  it("has a zero estimate that costs nothing", () => {
    expect(ZERO_COST_ESTIMATE.maxUsd).toBe(0);
  });
});

describe("roundLedgerUsd", () => {
  it("keeps eight decimals", () => {
    expect(roundLedgerUsd(0.1 + 0.2)).toBe(0.3);
    expect(roundLedgerUsd(0.0123)).toBe(0.0123);
    expect(roundLedgerUsd(1.234567891)).toBe(1.23456789);
  });
});

describe("PROVIDER_FEATURES", () => {
  it("knows its keys", () => {
    expect(isProviderFeatureKey("paa_live")).toBe(true);
    expect(isProviderFeatureKey("nope")).toBe(false);
  });

  it("caches only the ad-hoc live feature and the 6h shared archive/watch features", () => {
    expect(PROVIDER_FEATURES.rank_tracking.ttlSeconds).toBe(0);
    expect(PROVIDER_FEATURES.search_volume.ttlSeconds).toBe(0);
    expect(PROVIDER_FEATURES.paa_live.ttlSeconds).toBeGreaterThan(0);
    expect(PROVIDER_FEATURES.paa_live.scheduled).toBe(false);
    expect(PROVIDER_FEATURES.backlink_archive).toEqual({
      ttlSeconds: 6 * 60 * 60,
      scheduled: true,
    });
    expect(PROVIDER_FEATURES.domain_watch).toEqual({
      ttlSeconds: 6 * 60 * 60,
      scheduled: true,
    });
  });
});
