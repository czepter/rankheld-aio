import { describe, expect, it } from "vitest";

import {
  comparisonHost,
  hostVariants,
  isSameOrSubdomain,
  normalizeComparisonUrl,
  sameUrl,
} from "../page-comparison-url";

describe("normalizeComparisonUrl", () => {
  it("lower-cases the host, drops fragment, default port and tracking", () => {
    expect(
      normalizeComparisonUrl(
        "HTTPS://Www.Beispiel.DE:443/Pfad/Seite?b=2&utm_source=x&a=1&gclid=z&fbclid=y&msclkid=m#top",
      ),
    ).toBe("https://www.beispiel.de/Pfad/Seite?a=1&b=2");
  });

  it("keeps path case and a trailing slash", () => {
    expect(normalizeComparisonUrl("https://x.example/A/")).toBe(
      "https://x.example/A/",
    );
    expect(normalizeComparisonUrl("https://x.example/A")).toBe(
      "https://x.example/A",
    );
  });

  it("is null for other schemes and for garbage", () => {
    expect(normalizeComparisonUrl("ftp://x.example/")).toBeNull();
    expect(normalizeComparisonUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeComparisonUrl("nicht eine url")).toBeNull();
  });
});

describe("sameUrl", () => {
  it("ignores www, a trailing slash, tracking and the fragment", () => {
    expect(
      sameUrl("https://www.x.example/a/", "https://x.example/a?utm_medium=m#f"),
    ).toBe(true);
    expect(sameUrl("https://x.example/", "https://x.example")).toBe(true);
  });

  it("tells paths, hosts and queries apart", () => {
    expect(sameUrl("https://x.example/a", "https://x.example/b")).toBe(false);
    expect(sameUrl("https://x.example/a", "https://y.example/a")).toBe(false);
    expect(sameUrl("https://x.example/a?p=1", "https://x.example/a?p=2")).toBe(
      false,
    );
    expect(sameUrl("https://x.example/A", "https://x.example/a")).toBe(false);
    expect(sameUrl("nope", "nope")).toBe(false);
  });
});

describe("hosts", () => {
  it("drops www and lists both variants", () => {
    expect(comparisonHost("https://WWW.Beispiel.de/x")).toBe("beispiel.de");
    expect(hostVariants("https://www.beispiel.de/x")).toEqual([
      "beispiel.de",
      "www.beispiel.de",
    ]);
    expect(hostVariants("kaputt")).toEqual([]);
  });

  it("matches a subdomain but not a lookalike", () => {
    expect(isSameOrSubdomain("blog.beispiel.de", "beispiel.de")).toBe(true);
    expect(isSameOrSubdomain("beispiel.de", "beispiel.de")).toBe(true);
    expect(isSameOrSubdomain("xbeispiel.de", "beispiel.de")).toBe(false);
  });
});
