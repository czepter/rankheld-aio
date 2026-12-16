import { describe, expect, it, vi } from "vitest";

import { classifyBlocked } from "../blocking";
import { propertyCovers } from "../coverage";
import { urlCap } from "../limits";
import { resolveAuditOptions } from "../options";
import { retryAfterMs } from "../politeness";
import { nextRunAfter } from "../schedule";
import { sitemapLocations } from "../sitemaps";
import { isPageUrl, normalizeAuditUrl } from "../urls";

vi.mock("#server/db", () => ({ db: {} }));

describe("normalizeAuditUrl", () => {
  it.each([
    ["HTTPS://Example.COM:443/A?b=1#c", "https://example.com/A?b=1"],
    ["http://example.com.:80", "http://example.com/"],
    [
      "https://example.com/?utm_source=a&q=%20x&GCLID=1&_ga=2&mc_eid=3",
      "https://example.com/?q=%20x",
    ],
    ["https://example.com/?%75tm_id=1", "https://example.com/"],
    ["https://example.com/p?", "https://example.com/p"],
  ])("spells %s as %s", (input, expected) => {
    expect(normalizeAuditUrl(input)).toBe(expected);
  });

  it.each([
    "mailto:a@example.com",
    "https://user:pw@example.com/",
    "https://example.com:8080/",
    `https://example.com/${"a".repeat(2_000)}`,
    "nonsense",
  ])("cannot request %s", (input) => {
    expect(normalizeAuditUrl(input)).toBeNull();
  });

  it("never asks for assets or provider paths", () => {
    for (const path of ["/a.JPG", "/s.css", "/x/y.pdf", "/cdn-cgi/l/x"]) {
      expect(isPageUrl(`https://example.com${path}`)).toBe(false);
    }
    for (const path of ["/", "/a.html", "/v1.2/page", "/index.php"]) {
      expect(isPageUrl(`https://example.com${path}`)).toBe(true);
    }
  });
});

describe("propertyCovers", () => {
  it.each([
    ["sc-domain:example.com", "example.com", true],
    ["sc-domain:example.com", "blog.example.com", true],
    ["sc-domain:example.com", "badexample.com", false],
    ["sc-domain:example.com", "example.com.evil.test", false],
    ["sc-domain:müller.de", "www.xn--mller-kva.de", true],
    ["https://www.example.com/", "www.example.com", true],
    ["https://www.example.com/", "example.com", false],
    ["https://example.com/blog/", "example.com", true],
    ["nonsense", "example.com", false],
  ])("%s covers %s: %s", (property, host, covered) => {
    expect(propertyCovers(property, host)).toBe(covered);
  });
});

describe("resolveAuditOptions", () => {
  const resolve = (input: object, render = false) =>
    resolveAuditOptions(input, "example.com", render);

  it("turns Lighthouse off by default where the service is not configured", () => {
    expect(resolve({}).lighthouse).toBe("off");
  });

  it("fills in the defaults", () => {
    expect(resolve({}, true)).toEqual({
      startUrl: "https://example.com/",
      maxPages: 50,
      lighthouse: "auto",
      renderJavascript: false,
      excludePaths: [],
    });
  });

  it("keeps an explicit Lighthouse choice", () => {
    expect(resolve({ lighthouse: "off" }).lighthouse).toBe("off");
    expect(resolve({ lighthouse: "auto" }).lighthouse).toBe("auto");
  });

  it.each([
    [{ maxPages: 9 }, "AUDIT_INVALID_OPTIONS"],
    [{ maxPages: 10_001 }, "AUDIT_INVALID_OPTIONS"],
    [{ excludePaths: Array(21).fill("/a") }, "AUDIT_INVALID_OPTIONS"],
    [{ excludePaths: ["a".repeat(201)] }, "AUDIT_INVALID_OPTIONS"],
    [{ unknown: true }, "AUDIT_INVALID_OPTIONS"],
    [{ startUrl: "ftp://example.com/" }, "AUDIT_INVALID_START_URL"],
    [
      { startUrl: "https://example.com/tag/a", excludePaths: ["/tag/*"] },
      "AUDIT_START_URL_EXCLUDED",
    ],
    [{ renderJavascript: true }, "AUDIT_RENDER_UNAVAILABLE"],
  ])("refuses %j", (input, message) => {
    expect(() => resolve(input)).toThrow(message);
  });

  it("accepts rendering where there is a browser", () => {
    expect(resolve({ renderJavascript: true }, true).renderJavascript).toBe(
      true,
    );
  });
});

describe("classifyBlocked", () => {
  const page = (
    status: number,
    body = "",
    headers: Record<string, string> = {},
  ) =>
    classifyBlocked({
      status,
      headers: new Headers(headers),
      body: Buffer.from(body),
    });
  const title = "<title>Just a moment...</title>";
  const script = "<script>window._cf_chl_opt={}</script>";

  it("recognises refusals and challenges", () => {
    expect(page(403)).toBe("forbidden");
    expect(page(401)).toBe("forbidden");
    expect(page(403, script)).toBe("challenge");
    expect(page(503, title)).toBe("challenge");
    expect(page(202, script)).toBe("challenge");
    expect(page(200, title + script)).toBe("challenge");
    expect(page(405, "", { "x-amzn-waf-action": "captcha" })).toBe("challenge");
  });

  it("reads a hostile document quickly", () => {
    const started = performance.now();
    expect(page(200, "<title".repeat(20_000))).toBeNull();
    expect(performance.now() - started).toBeLessThan(100);
  });

  it("leaves ordinary answers alone", () => {
    expect(page(200, title)).toBeNull();
    expect(page(200, script)).toBeNull();
    expect(page(503, "<title>Maintenance</title>")).toBeNull();
    expect(page(404, title + script)).toBeNull();
  });
});

describe("small rules", () => {
  it("bounds the wait of a 429", () => {
    const wait = (value?: string) =>
      retryAfterMs(
        new Headers(value ? { "retry-after": value } : {}),
        Date.parse("2026-01-01T00:00:00Z"),
      );
    expect(wait("7")).toBe(7_000);
    expect(wait("9999")).toBe(120_000);
    expect(wait("Thu, 01 Jan 2026 00:00:05 GMT")).toBe(5_000);
    expect(wait("soon")).toBe(30_000);
    expect(wait()).toBe(30_000);
  });

  it("caps the URLs of a run", () => {
    expect([10, 50, 1_000, 10_000].map(urlCap)).toEqual([
      500, 1_000, 20_000, 50_000,
    ]);
  });

  it("moves a schedule on by a week or a month", () => {
    const from = new Date("2026-01-31T00:30:00Z");
    expect(nextRunAfter(from, "weekly").toISOString()).toBe(
      "2026-02-07T00:30:00.000Z",
    );
    expect(nextRunAfter(from, "monthly").toISOString()).toBe(
      "2026-02-28T00:30:00.000Z",
    );
  });

  it("reads sitemap locations without an XML tree", () => {
    expect([
      ...sitemapLocations(
        "<urlset><url><loc> https://a.test/?x=1&amp;y=&#50; </loc><image:loc>https://a.test/i.png</image:loc></url><url><loc><![CDATA[https://a.test/c&d]]></loc></url><url><loc>",
      ),
    ]).toEqual(["https://a.test/?x=1&y=2", "https://a.test/c&d"]);
  });
});
