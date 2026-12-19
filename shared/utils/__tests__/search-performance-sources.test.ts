import { describe, expect, it } from "vitest";
import { pageIdentityKey } from "../../../server/utils/project-pages";
import {
  defaultSearchPerformanceSource,
  resolveSearchPerformanceSource,
  searchPerformancePageKey,
  searchPerformanceQueryKey,
  sourceIncludesBing,
  sourceIncludesGoogle,
} from "../search-performance-sources";

const ok = { connected: true, gate: "ok" } as const;
const expired = { connected: true, gate: "reauth" } as const;
const none = { connected: false, gate: "missing" } as const;

describe("search performance source", () => {
  it("defaults to both only while Bing works", () => {
    expect(defaultSearchPerformanceSource(ok)).toBe("all");
    expect(defaultSearchPerformanceSource(expired)).toBe("google");
    expect(defaultSearchPerformanceSource(none)).toBe("google");
  });

  it("is google without a Bing site, whatever the URL says", () => {
    expect(resolveSearchPerformanceSource("bing", none)).toBe("google");
    expect(resolveSearchPerformanceSource("all", none)).toBe("google");
    expect(resolveSearchPerformanceSource(undefined, none)).toBe("google");
  });

  it("honours a valid URL value and falls back to the default", () => {
    expect(resolveSearchPerformanceSource("bing", ok)).toBe("bing");
    expect(resolveSearchPerformanceSource(["google", "bing"], ok)).toBe(
      "google",
    );
    expect(resolveSearchPerformanceSource("bing", expired)).toBe("bing");
    expect(resolveSearchPerformanceSource("yahoo", ok)).toBe("all");
    expect(resolveSearchPerformanceSource(undefined, expired)).toBe("google");
  });

  it("says which sources a view reads", () => {
    expect(sourceIncludesGoogle("all")).toBe(true);
    expect(sourceIncludesBing("all")).toBe(true);
    expect(sourceIncludesGoogle("bing")).toBe(false);
    expect(sourceIncludesBing("google")).toBe(false);
  });
});

describe("join keys", () => {
  it("normalizes queries like the keyword store", () => {
    expect(searchPerformanceQueryKey("  Foto   Studio JENA ")).toBe(
      "foto studio jena",
    );
  });

  it.each([
    "https://www.beispiel.de/",
    "https://www.beispiel.de/portrait/",
    "https://WWW.Beispiel.de/portrait",
    "https://www.beispiel.de/portrait?x=1",
    "https://www.beispiel.de/#top",
  ])("keeps the server's page key for %s", (url) => {
    expect(searchPerformancePageKey(url)).toBe(pageIdentityKey(url) ?? url);
  });

  it("meets a slash and a no-slash URL on one key", () => {
    expect(searchPerformancePageKey("https://a.de/x/")).toBe(
      searchPerformancePageKey("https://a.de/x"),
    );
  });
});
