import { describe, expect, it } from "vitest";

import { isAllowed, matchPattern, parseRobotsTxt } from "../robots-txt";

const allowed = (file: string, path: string, agents = ["googlebot"]) =>
  isAllowed(parseRobotsTxt(file), agents, `https://example.test${path}`);

describe("robots.txt", () => {
  it("shares rules between stacked agents", () => {
    const file = "User-agent: a\nUser-agent: rankheld\nDisallow: /x";

    expect(allowed(file, "/x", ["a"])).toBe(false);
    expect(allowed(file, "/x", ["rankheld"])).toBe(false);
  });

  it("lets a named group replace * without merging", () => {
    const file =
      "User-agent: *\nDisallow: /b\n\nUser-agent: googlebot\nDisallow: /a";

    expect(allowed(file, "/a")).toBe(false);
    expect(allowed(file, "/b")).toBe(true);
    expect(allowed(file, "/a", ["otherbot"])).toBe(true);
    expect(allowed(file, "/b", ["otherbot"])).toBe(false);
  });

  it("takes the first agent token that has a group", () => {
    const file =
      "User-agent: rankheld\nDisallow: /a\nUser-agent: rankheldaudit\nDisallow: /b";

    expect(allowed(file, "/a", ["rankheldaudit", "rankheld"])).toBe(true);
    expect(allowed(file, "/b", ["rankheldaudit", "rankheld"])).toBe(false);
  });

  it("matches the product token exactly and case-insensitively", () => {
    const file = "User-agent: GoogleBot/2.1\nDisallow: /a";

    expect(allowed(file, "/a")).toBe(false);
    expect(allowed("User-agent: googlebot-news\nDisallow: /a", "/a")).toBe(
      true,
    );
  });

  it("merges two groups for the same agent", () => {
    const file =
      "User-agent: *\nDisallow: /a\nUser-agent: x\nDisallow: /x\nUser-agent: *\nDisallow: /b";

    expect(allowed(file, "/a")).toBe(false);
    expect(allowed(file, "/b")).toBe(false);
  });

  it("does not let other directives end a list of agents", () => {
    const file =
      "User-agent: googlebot\nSitemap: https://example.test/s.xml\nUser-agent: x\nDisallow: /a";

    expect(allowed(file, "/a")).toBe(false);
  });

  it("allows everything without a group or with an empty Disallow", () => {
    expect(allowed("", "/a")).toBe(true);
    expect(allowed("User-agent: x\nDisallow: /", "/a")).toBe(true);
    expect(
      allowed(
        "User-agent: googlebot\nDisallow:\nUser-agent: *\nDisallow: /",
        "/a",
      ),
    ).toBe(true);
  });

  it("anchors with $", () => {
    const file = "User-agent: *\nDisallow: /*.pdf$";

    expect(allowed(file, "/a.pdf")).toBe(false);
    expect(allowed(file, "/a.pdf?x=1")).toBe(true);
  });

  it("expands * inside a pattern", () => {
    const file = "User-agent: *\nDisallow: /shop/*/cart";

    expect(allowed(file, "/shop/de/cart")).toBe(false);
    expect(allowed(file, "/shop/a/b/cart/x")).toBe(false);
    expect(allowed(file, "/shop/cart")).toBe(true);
  });

  it("lets the longest match win and allow win a tie", () => {
    const longest = "User-agent: *\nDisallow: /shop\nAllow: /shop/sale";
    const tie = "User-agent: *\nDisallow: /page\nAllow: /page";

    expect(allowed(longest, "/shop/sale")).toBe(true);
    expect(allowed(longest, "/shop/other")).toBe(false);
    expect(allowed(tie, "/page")).toBe(true);
  });

  it("matches query strings", () => {
    const file = "User-agent: *\nDisallow: /*?sort=";

    expect(allowed(file, "/list?sort=price")).toBe(false);
    expect(allowed(file, "/list")).toBe(true);
  });

  it("always allows robots.txt itself", () => {
    expect(allowed("User-agent: *\nDisallow: /", "/robots.txt")).toBe(true);
  });

  it("reads a BOM, comments and CRLF", () => {
    const file = "\uFEFFUser-agent: * # all\r\nDisallow: /a # no\r\n";

    expect(allowed(file, "/a")).toBe(false);
  });

  it("matches non-ASCII paths however they are written", () => {
    expect(allowed("User-agent: *\nDisallow: /über", "/%c3%bcber")).toBe(false);
    expect(allowed("User-agent: *\nDisallow: /%c3%bcber", "/über")).toBe(false);
  });
});

describe("matchPattern", () => {
  it.each([
    ["/a", "/ab", true],
    ["/a$", "/ab", false],
    ["/a$", "/a", true],
    ["*/b", "/a/b", true],
    ["/a*a$", "/a", false],
    ["/a*a$", "/aa", true],
    ["/*x*y", "/1x2y3", true],
    ["/*x*y", "/1y2x3", false],
  ])("%s against %s", (pattern, path, expected) => {
    expect(matchPattern(pattern, path)).toBe(expected);
  });

  it("stays fast with many wildcards", () => {
    const started = performance.now();
    matchPattern(`/${"*a".repeat(200)}*b$`, `/${"a".repeat(5000)}`);

    expect(performance.now() - started).toBeLessThan(100);
  });
});
