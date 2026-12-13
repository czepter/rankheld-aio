import { describe, expect, it } from "vitest";

import {
  hostOfRootUrl,
  indexNowErrorForStatus,
  indexNowHostsOf,
  indexNowKeyFileName,
  indexNowKeyLocation,
  isIndexNowKey,
  normalizeIndexNowUrl,
  parseSitemapLastmod,
} from "../indexnow";

describe("hosts of a project", () => {
  it("names the bare and the www host, bare first", () => {
    expect(indexNowHostsOf("https://rankheld.com")).toEqual([
      "rankheld.com",
      "www.rankheld.com",
    ]);
    expect(indexNowHostsOf("https://WWW.Rankheld.com/path")).toEqual([
      "rankheld.com",
      "www.rankheld.com",
    ]);
  });

  it("reads a root url without a scheme", () => {
    expect(hostOfRootUrl("example.com/blog")).toBe("example.com");
  });

  it("has no host for something that is not an address", () => {
    expect(indexNowHostsOf("")).toEqual([]);
    expect(hostOfRootUrl("http://")).toBeNull();
  });
});

describe("the key file", () => {
  it("is <key>.txt on the https origin of a host", () => {
    const key = "0123456789abcdef0123456789abcdef";
    expect(indexNowKeyFileName(key)).toBe(`${key}.txt`);
    expect(indexNowKeyLocation("example.com", key)).toBe(
      `https://example.com/${key}.txt`,
    );
  });

  it("accepts 32 lower-case hex characters only", () => {
    expect(isIndexNowKey("0123456789abcdef0123456789abcdef")).toBe(true);
    expect(isIndexNowKey("0123456789ABCDEF0123456789ABCDEF")).toBe(false);
    expect(isIndexNowKey("0123456789abcdef")).toBe(false);
    expect(isIndexNowKey("0123456789abcdef0123456789abcdeg")).toBe(false);
  });
});

describe("normalizeIndexNowUrl", () => {
  it("keeps an http(s) URL and drops the fragment", () => {
    expect(normalizeIndexNowUrl(" https://Example.com/a?x=1#top ")).toEqual({
      ok: true,
      url: "https://example.com/a?x=1",
      host: "example.com",
    });
  });

  it("keeps a non-default port in the host, so the URL is foreign", () => {
    expect(normalizeIndexNowUrl("https://example.com:8443/a")).toMatchObject({
      ok: true,
      host: "example.com:8443",
    });
  });

  it.each([
    "",
    "   ",
    "not a url",
    "ftp://example.com/a",
    "javascript:alert(1)",
    "https://user:pass@example.com/a",
    `https://example.com/${"a".repeat(2100)}`,
  ])("refuses %j", (raw) => {
    expect(normalizeIndexNowUrl(raw)).toEqual({ ok: false });
  });
});

describe("indexNowErrorForStatus", () => {
  it.each([
    [400, "bad_request"],
    [403, "key_invalid"],
    [422, "url_host_mismatch"],
    [429, "too_many_requests"],
    [404, "rejected"],
    [500, "server_error"],
    [503, "server_error"],
    [301, "unexpected_redirect"],
  ])("maps %d to %s", (status, code) => {
    expect(indexNowErrorForStatus(status)).toBe(code);
  });
});

describe("parseSitemapLastmod", () => {
  it("reads a date and a date with time and offset", () => {
    expect(parseSitemapLastmod("2026-12-01")?.toISOString()).toBe(
      "2026-12-01T00:00:00.000Z",
    );
    expect(
      parseSitemapLastmod("2026-12-01T10:00:00+01:00")?.toISOString(),
    ).toBe("2026-12-01T09:00:00.000Z");
  });

  it("is null for nothing or for text that is no date", () => {
    expect(parseSitemapLastmod(null)).toBeNull();
    expect(parseSitemapLastmod("  ")).toBeNull();
    expect(parseSitemapLastmod("yesterday")).toBeNull();
  });
});
