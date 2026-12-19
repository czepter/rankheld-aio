import { describe, expect, it } from "vitest";

import { combinedNoticeKey, combinedWeeks } from "../search-performance-list";

const weeks = { from: "2026-11-02", to: "2026-11-29", droppedPartial: 0 };
const meta = (patch = {}) => ({
  connected: true,
  reauthRequired: false,
  excludedReason: null,
  weeks,
  ...patch,
});

describe("combinedNoticeKey", () => {
  it("is empty while Bing was not asked", () => {
    expect(
      combinedNoticeKey({
        includeBing: false,
        requestFailed: true,
        meta: null,
      }),
    ).toBeNull();
  });

  it("names a failed request and the filters Bing cannot honour", () => {
    const input = { includeBing: true, requestFailed: false };
    expect(
      combinedNoticeKey({ ...input, requestFailed: true, meta: null }),
    ).toBe("searchPerformance.bingFailed");
    expect(
      combinedNoticeKey({
        ...input,
        meta: meta({ excludedReason: "country_filter" }),
      }),
    ).toBe("searchPerformance.bingFilterHidden");
    expect(
      combinedNoticeKey({
        ...input,
        meta: meta({ excludedReason: "brand_filter" }),
      }),
    ).toBe("bing.kpi.brandHidden");
    expect(combinedNoticeKey({ ...input, meta: meta() })).toBeNull();
  });
});

describe("combinedWeeks", () => {
  it("gives the weeks only when Bing was read", () => {
    expect(combinedWeeks({ includeBing: false, meta: meta() })).toBeNull();
    expect(combinedWeeks({ includeBing: true, meta: meta() })).toEqual(weeks);
    expect(combinedWeeks({ includeBing: true, meta: null })).toBeNull();
  });
});
