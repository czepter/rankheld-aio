import { describe, expect, it } from "vitest";

import {
  classifyMeasurement,
  isShortList,
  inferFailedPages,
  isTaskInFlight,
  isValidObservation,
  normalizeProviderError,
  pagesForDepth,
  summarizeSerpFeatures,
} from "../serp-measurement";

describe("classifyMeasurement", () => {
  it("is ok when the full depth was fetched", () => {
    expect(
      classifyMeasurement({ depthRequested: 50, failedPages: [] }),
    ).toEqual({
      status: "ok",
      depthRequested: 50,
      depthFetched: 50,
      pagesRequested: 5,
      pagesOk: 5,
      failedPages: [],
    });
  });

  // Acceptance criterion 2: page 3 of 3 fails -> partial, [3], depth 20.
  it("page 3 failing yields partial with failed_pages [3] and depth 20", () => {
    expect(
      classifyMeasurement({ depthRequested: 30, failedPages: [3] }),
    ).toMatchObject({
      status: "partial",
      depthFetched: 20,
      pagesRequested: 3,
      pagesOk: 2,
      failedPages: [3],
    });
  });

  it("depth_fetched is gapless: page 2 failing with page 3 ok stays 10", () => {
    const result = classifyMeasurement({
      depthRequested: 30,
      failedPages: [2],
    });
    expect(result.depthFetched).toBe(10);
    expect(result.pagesOk).toBe(2);
    expect(result.status).toBe("partial");
  });

  it("is failed when page 1 is missing", () => {
    expect(
      classifyMeasurement({ depthRequested: 20, failedPages: [1] }),
    ).toMatchObject({ status: "failed", depthFetched: 0 });
  });

  it("is empty with depth 0 and every page failed for an empty response", () => {
    expect(
      classifyMeasurement({ depthRequested: 20, failedPages: [], empty: true }),
    ).toMatchObject({
      status: "empty",
      depthFetched: 0,
      pagesOk: 0,
      failedPages: [1, 2],
    });
  });

  it("caps depth_fetched at the requested depth for a non-multiple of 10", () => {
    expect(
      classifyMeasurement({ depthRequested: 25, failedPages: [] }).depthFetched,
    ).toBe(25);
  });

  it("ignores out-of-range and duplicate failed pages", () => {
    expect(
      classifyMeasurement({ depthRequested: 20, failedPages: [2, 2, 9, 0] })
        .failedPages,
    ).toEqual([2]);
  });
});

describe("a list that ends before the requested depth", () => {
  const short = classifyMeasurement({
    depthRequested: 50,
    failedPages: [],
    deliveredDepth: 30,
  });

  it("is partial at the delivered depth, without failed pages", () => {
    expect(short).toMatchObject({
      status: "partial",
      depthFetched: 30,
      pagesOk: 3,
      failedPages: [],
    });
    expect(isShortList(short)).toBe(true);
  });

  it("is not confused with a list that has a hole", () => {
    const holed = classifyMeasurement({
      depthRequested: 50,
      failedPages: [2],
      deliveredDepth: 30,
    });
    expect(holed).toMatchObject({
      status: "partial",
      depthFetched: 10,
      pagesOk: 2,
    });
    expect(isShortList(holed)).toBe(false);
  });
});

describe("inferFailedPages", () => {
  const ranks = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i);

  it("reports a hole before a later page that has results", () => {
    expect(inferFailedPages([...ranks(1, 10), ...ranks(21, 30)], 30)).toEqual([
      2,
    ]);
  });

  it("does not report trailing empty pages (a short SERP is legitimate)", () => {
    expect(inferFailedPages(ranks(1, 14), 30)).toEqual([]);
  });

  it("reports nothing for a complete result", () => {
    expect(inferFailedPages(ranks(1, 20), 20)).toEqual([]);
  });

  it("reports page 1 when only later pages arrived", () => {
    expect(inferFailedPages(ranks(11, 20), 20)).toEqual([1]);
  });
});

describe("pagesForDepth", () => {
  it("rounds up and is at least one page", () => {
    expect(pagesForDepth(1)).toBe(1);
    expect(pagesForDepth(10)).toBe(1);
    expect(pagesForDepth(11)).toBe(2);
    expect(pagesForDepth(0)).toBe(1);
  });
});

describe("isValidObservation", () => {
  it("only trusts ok, or partial with a hit", () => {
    expect(isValidObservation("ok", false)).toBe(true);
    expect(isValidObservation("partial", true)).toBe(true);
    expect(isValidObservation("partial", false)).toBe(false);
    expect(isValidObservation("failed", true)).toBe(false);
    expect(isValidObservation("empty", false)).toBe(false);
  });
});

describe("normalizeProviderError", () => {
  it("maps timeouts, rate limits and blocks from the message", () => {
    expect(normalizeProviderError(50000, "Request timed out")).toBe("timeout");
    expect(normalizeProviderError(40000, "Too many requests")).toBe(
      "rate_limited",
    );
    expect(normalizeProviderError(40000, "blocked by captcha")).toBe(
      "captcha_or_blocked",
    );
  });

  it("maps known status codes and falls back sensibly", () => {
    expect(normalizeProviderError(40202, "")).toBe("rate_limited");
    expect(normalizeProviderError(50401, "")).toBe("timeout");
    expect(normalizeProviderError(50000, "Internal Error")).toBe(
      "provider_error",
    );
    expect(normalizeProviderError(null, "")).toBe("unknown");
  });
});

describe("isTaskInFlight", () => {
  it("treats handed / queued as not an outcome", () => {
    expect(isTaskInFlight(40601)).toBe(true);
    expect(isTaskInFlight(40602)).toBe(true);
    expect(isTaskInFlight(50000)).toBe(false);
    expect(isTaskInFlight(null)).toBe(false);
  });
});

describe("summarizeSerpFeatures", () => {
  it("flags the three tracked features and the organic count", () => {
    expect(summarizeSerpFeatures(["ai_overview", "images"], 9)).toEqual({
      ai_overview: true,
      local_pack: false,
      featured_snippet: false,
      organic_count: 9,
    });
  });
});
