import { describe, expect, it } from "vitest";

import {
  createLandingPageMatcher,
  landingPageKey,
  matchLandingPage,
} from "../analytics-url-match";

const pages = [
  { id: 1, url: "https://example.com/" },
  { id: 2, url: "https://example.com/blog/post" },
  { id: 3, url: "https://example.com/blog/post-2" },
];

describe("matchLandingPage", () => {
  it("matches a www host, a query string, upper case and a trailing slash", () => {
    expect(
      matchLandingPage("www.example.com", "/Blog/Post/?utm=x", pages),
    ).toBe(2);
  });

  it("does not match a different path that only starts the same", () => {
    expect(matchLandingPage("example.com", "/blog/post-3", pages)).toBeNull();
    expect(matchLandingPage("example.com", "/blog", pages)).toBeNull();
  });

  it("matches the root path", () => {
    expect(matchLandingPage("example.com", "/", pages)).toBe(1);
  });

  it("never matches placeholders or empty values", () => {
    expect(matchLandingPage("example.com", "(not set)", pages)).toBeNull();
    expect(matchLandingPage("example.com", "", pages)).toBeNull();
    expect(matchLandingPage("example.com", "blog/post", pages)).toBeNull();
    expect(matchLandingPage("(not set)", "/blog/post", pages)).toBeNull();
    expect(matchLandingPage("", "/blog/post", pages)).toBeNull();
  });

  it("decodes percent-encoding on both sides", () => {
    const umlaut = [{ id: 7, url: "https://example.com/%C3%BCber-uns" }];
    expect(matchLandingPage("example.com", "/über-uns", umlaut)).toBe(7);
    expect(matchLandingPage("example.com", "/%C3%9Cber-uns/", umlaut)).toBe(7);
    const decoded = [{ id: 8, url: "https://example.com/über-uns" }];
    expect(matchLandingPage("example.com", "/%C3%BCber-uns", decoded)).toBe(8);
    // An invalid sequence does not throw and does not match by accident.
    expect(matchLandingPage("example.com", "/%E0%A4%A", umlaut)).toBeNull();
  });

  it("does not match another host", () => {
    expect(
      matchLandingPage("shop.example.com", "/blog/post", pages),
    ).toBeNull();
  });

  it("lets the lowest page id win when two pages share a key", () => {
    const duplicates = [
      { id: 9, url: "https://example.com/Blog" },
      { id: 4, url: "https://example.com/blog/" },
    ];
    expect(matchLandingPage("example.com", "/blog", duplicates)).toBe(4);
    expect(
      matchLandingPage("example.com", "/blog", [...duplicates].reverse()),
    ).toBe(4);
  });

  it("skips pages whose URL cannot be parsed", () => {
    const matcher = createLandingPageMatcher([
      { id: 1, url: "not a url" },
      { id: 2, url: "https://example.com/a" },
    ]);
    expect(matcher("example.com", "/a")).toBe(2);
  });
});

describe("landingPageKey", () => {
  it("drops the fragment and the query", () => {
    expect(landingPageKey("example.com", "/a?x=1#top")).toBe(
      landingPageKey("example.com", "/a"),
    );
  });
});
