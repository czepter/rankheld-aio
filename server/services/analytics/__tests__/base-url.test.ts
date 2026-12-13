import { describe, expect, it } from "vitest";

import {
  analyticsApiBase,
  normalizeAnalyticsBaseUrl,
} from "../providers/base-url";

describe("normalizeAnalyticsBaseUrl", () => {
  it.each([
    ["stats.example.test", "https://stats.example.test"],
    ["https://Stats.Example.Test/", "https://stats.example.test"],
    [
      "https://example.test/matomo/index.php?module=API#x",
      "https://example.test/matomo",
    ],
    ["https://example.test/matomo/", "https://example.test/matomo"],
  ])("stores %s as %s", (typed, stored) => {
    expect(normalizeAnalyticsBaseUrl("matomo", "own", typed)).toBe(stored);
  });

  it("cuts the API path of an Umami address", () => {
    expect(
      normalizeAnalyticsBaseUrl("umami", "own", "https://u.example.test/api/"),
    ).toBe("https://u.example.test");
  });

  it("means the hosted service for its own hosts", () => {
    expect(
      normalizeAnalyticsBaseUrl("plausible", "cloud", undefined),
    ).toBeNull();
    expect(
      normalizeAnalyticsBaseUrl("plausible", "own", "https://plausible.io/"),
    ).toBeNull();
    expect(
      normalizeAnalyticsBaseUrl("umami", "own", "cloud.umami.is"),
    ).toBeNull();
    expect(analyticsApiBase("umami", null)).toBe("https://api.umami.is/v1");
  });

  it("needs an address for Matomo, hosted or not", () => {
    expect(
      normalizeAnalyticsBaseUrl("matomo", "cloud", "me.matomo.cloud"),
    ).toBe("https://me.matomo.cloud");
    expect(() => normalizeAnalyticsBaseUrl("matomo", "cloud", "")).toThrow(
      "not allowed",
    );
  });

  it.each([
    "http://stats.example.test",
    "ftp://stats.example.test",
    "https://user:secret@stats.example.test",
    "https://",
    "not a url",
  ])("refuses %s", (typed) => {
    expect(() => normalizeAnalyticsBaseUrl("matomo", "own", typed)).toThrow(
      "not allowed",
    );
  });
});
