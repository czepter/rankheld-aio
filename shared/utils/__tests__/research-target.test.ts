import { describe, expect, it } from "vitest";

import {
  RESEARCH_TARGET_MESSAGES,
  RESEARCH_TARGET_REASONS,
  defaultResearchScope,
  isHostWithin,
  parseResearchTarget,
} from "../research-target";

function ok(input: string, scope?: Parameters<typeof parseResearchTarget>[1]) {
  const parsed = parseResearchTarget(input, scope);
  if (!parsed.ok) throw new Error(`rejected ${input}: ${parsed.reason}`);
  return parsed.target;
}

function reason(input: string) {
  const parsed = parseResearchTarget(input);
  return parsed.ok ? null : parsed.reason;
}

describe("parseResearchTarget", () => {
  it("normalises the example of the story", () => {
    expect(ok("https://www.example.com/blog/post?x=1#top")).toEqual({
      host: "example.com",
      path: "/blog/post",
      scope: "folder",
      display: "example.com/blog/post",
    });
  });

  it("defaults a bare domain to subdomains and a path to folder", () => {
    expect(ok("example.com")).toMatchObject({ scope: "subdomains", path: "" });
    expect(ok("example.com/blog/")).toMatchObject({
      scope: "folder",
      path: "/blog/",
    });
    expect(defaultResearchScope(false)).toBe("subdomains");
    expect(defaultResearchScope(true)).toBe("folder");
  });

  it("adds https, lower-cases, drops www, port, trailing dot, query and fragment", () => {
    expect(ok("  WWW.Example.COM.:8080/Path/?q=1#f  ")).toMatchObject({
      host: "example.com",
      path: "/Path/",
    });
    expect(ok("//example.com/a")).toMatchObject({
      host: "example.com",
      path: "/a",
    });
    expect(ok("http://example.com")).toMatchObject({ host: "example.com" });
  });

  it("converts international names to their ASCII form", () => {
    expect(ok("münchen.de").host).toBe("xn--mnchen-3ya.de");
    expect(ok("https://www.bücher.example/über-uns").host).toBe(
      "xn--bcher-kva.example",
    );
  });

  it("keeps www.com, which is a real domain", () => {
    expect(ok("www.com").host).toBe("www.com");
  });

  it("drops the path for domain and subdomains", () => {
    expect(ok("example.com/blog/", "domain")).toMatchObject({
      scope: "domain",
      path: "",
      display: "example.com",
    });
    expect(ok("example.com/blog/", "subdomains").path).toBe("");
  });

  it("takes url on a bare domain as the home page", () => {
    expect(ok("example.com", "url")).toMatchObject({ scope: "url", path: "/" });
    expect(ok("example.com/pricing", "url")).toMatchObject({
      path: "/pricing",
    });
  });

  it("lets folder on a bare domain stay a folder without a path", () => {
    expect(ok("example.com", "folder")).toMatchObject({
      scope: "folder",
      path: "",
    });
  });

  it.each([
    ["", "empty"],
    ["   ", "empty"],
    [`example.com/${"a".repeat(2050)}`, "too_long"],
    ["ftp://example.com", "unsupported_scheme"],
    ["javascript:alert(1)", "unsupported_scheme"],
    ["mailto:me@example.com", "unsupported_scheme"],
    ["https://user:pw@example.com", "credentials"],
    ["https://user@example.com", "credentials"],
    ["192.168.0.1", "ip_address"],
    ["http://10.0.0.1/admin", "ip_address"],
    ["[::1]", "ip_address"],
    ["https://[2001:db8::1]/x", "ip_address"],
    ["http://2130706433", "ip_address"],
    ["1.2.3.999", "ip_address"],
    ["localhost", "invalid_domain"],
    ["exa mple.com", "invalid_domain"],
    ["exa_mple.com", "invalid_domain"],
    ["-example.com", "invalid_domain"],
    ["example-.com", "invalid_domain"],
    [`${"a".repeat(64)}.com`, "invalid_domain"],
    [`${"a.".repeat(130)}com`, "invalid_domain"],
    ["example.123", "invalid_domain"],
    ["example..com", "invalid_domain"],
  ])("rejects %j with %s", (input, expected) => {
    expect(reason(input)).toBe(expected);
  });

  it("has a readable message for every reason", () => {
    for (const code of RESEARCH_TARGET_REASONS) {
      expect(RESEARCH_TARGET_MESSAGES[code].length).toBeGreaterThan(10);
    }
  });

  it("accepts a host with a port and a user-less colon in the path", () => {
    expect(ok("example.com:8080/a:b")).toMatchObject({
      host: "example.com",
      path: "/a:b",
    });
  });
});

describe("isHostWithin", () => {
  it("is true for the domain and for names below it only", () => {
    expect(isHostWithin("example.com", "example.com")).toBe(true);
    expect(isHostWithin("shop.example.com", "example.com")).toBe(true);
    expect(isHostWithin("badexample.com", "example.com")).toBe(false);
    expect(isHostWithin("example.com", "shop.example.com")).toBe(false);
  });
});
