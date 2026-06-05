import { describe, it, expect } from "vitest";
import { extractCanonicalHref } from "./page-status-check";
// import { processPageStatusCheck } from "./page-status-check";

describe("processPageStatusCheck", () => {
  it.skip("should check page status code and final URL", async () => {
    // TODO: Implement test
    expect(true).toBe(true);
  });

  it.skip("should track redirect chains correctly", async () => {
    // TODO: Implement test
    expect(true).toBe(true);
  });
});

describe("extractCanonicalHref", () => {
  it("returns an absolute canonical URL from a link tag", () => {
    expect(
      extractCanonicalHref(
        '<html><head><link rel="canonical" href="/story/hochzeit-im-kreuzgewoelbe-schoengleina/"></head></html>',
        "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina",
      ),
    ).toBe(
      "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
    );
  });

  it("handles attributes in any order and ignores non-canonical links", () => {
    expect(
      extractCanonicalHref(
        '<link href="/feed.xml" rel="alternate"><link href="https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/" data-x="1" rel="canonical">',
        "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina",
      ),
    ).toBe(
      "https://50mm-freunde.de/story/hochzeit-im-kreuzgewoelbe-schoengleina/",
    );
  });

  it("returns null when the canonical href is missing or invalid", () => {
    expect(
      extractCanonicalHref(
        '<html><head><link rel="canonical"></head></html>',
        "https://50mm-freunde.de/",
      ),
    ).toBeNull();
    expect(
      extractCanonicalHref(
        '<html><head><link rel="canonical" href="javascript:alert(1)"></head></html>',
        "https://50mm-freunde.de/",
      ),
    ).toBeNull();
  });
});
