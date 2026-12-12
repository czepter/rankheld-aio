import { describe, expect, it } from "vitest";

import { comparableAddress } from "../comparable-address";

describe("comparableAddress", () => {
  it("ignores scheme, www, trailing slash, default port and fragment", () => {
    const forms = [
      "https://example.com/a/b",
      "http://example.com/a/b/",
      "https://www.example.com/a/b",
      "https://EXAMPLE.com:443/a/b#top",
      "example.com/a/b",
    ];
    const keys = new Set(forms.map((f) => comparableAddress(f)));
    expect(keys).toEqual(new Set(["example.com/a/b"]));
  });

  it("treats percent-encoding differences as one address", () => {
    expect(comparableAddress("https://example.com/caf%C3%A9")).toBe(
      comparableAddress("https://example.com/café"),
    );
    expect(comparableAddress("https://example.com/a%2fb")).toBe(
      comparableAddress("https://example.com/a%2Fb"),
    );
  });

  it("reads the query in any encoding, and keeps & = + apart", () => {
    expect(comparableAddress("https://example.com/s?q=caf%c3%a9")).toBe(
      comparableAddress("https://example.com/s?q=café"),
    );
    expect(comparableAddress("https://example.com/s?q=%7E")).toBe(
      comparableAddress("https://example.com/s?q=~"),
    );
    expect(comparableAddress("https://example.com/s?q=a+b")).not.toBe(
      comparableAddress("https://example.com/s?q=a%2Bb"),
    );
    expect(comparableAddress("https://example.com/s?q=a%26b")).not.toBe(
      comparableAddress("https://example.com/s?q=a&b"),
    );
  });

  it("can tell a trailing slash apart", () => {
    const keep = { keepTrailingSlash: true };
    expect(comparableAddress("https://example.com/a/", keep)).not.toBe(
      comparableAddress("https://example.com/a", keep),
    );
  });

  it("keeps the query and tells different paths apart", () => {
    expect(comparableAddress("https://example.com/a?x=1")).not.toBe(
      comparableAddress("https://example.com/a"),
    );
    expect(comparableAddress("https://example.com/a")).not.toBe(
      comparableAddress("https://example.com/b"),
    );
  });

  it("compares international host names in their ASCII form", () => {
    expect(comparableAddress("https://Müller.de/x")).toBe(
      comparableAddress("https://xn--mller-kva.de/x"),
    );
  });

  it("is null for anything that is not an http address", () => {
    expect(comparableAddress("")).toBeNull();
    expect(comparableAddress("mailto:a@b.c")).toBeNull();
    expect(comparableAddress("javascript:alert(1)")).toBeNull();
  });

  it("does not throw on a broken percent escape", () => {
    expect(comparableAddress("https://example.com/%E0%A4%A")).toEqual(
      expect.any(String),
    );
  });
});
