import { describe, it, expect } from "vitest";
import {
  extractCanonicalHref,
  extractMetaRobotsContent,
  isBlockedByRobotsTxt,
} from "./page-status-check";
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

describe("extractMetaRobotsContent", () => {
  it("returns robots directives from robots and googlebot meta tags", () => {
    expect(
      extractMetaRobotsContent(
        '<meta name="viewport" content="width=device-width"><meta content="noindex, follow" name="robots">',
      ),
    ).toBe("noindex, follow");

    expect(
      extractMetaRobotsContent(
        '<meta name="googlebot" content="noindex"><meta name="robots" content="index">',
      ),
    ).toBe("noindex");
  });

  it("returns null when no robots meta content exists", () => {
    expect(extractMetaRobotsContent("<html><head></head></html>")).toBeNull();
  });
});

describe("isBlockedByRobotsTxt", () => {
  it("matches the most specific robots.txt allow and disallow rule", () => {
    const robotsTxt = [
      "User-agent: *",
      "Disallow: /private/",
      "Allow: /private/public/",
    ].join("\n");

    expect(
      isBlockedByRobotsTxt(robotsTxt, "https://50mm-freunde.de/private/story/"),
    ).toBe(true);
    expect(
      isBlockedByRobotsTxt(
        robotsTxt,
        "https://50mm-freunde.de/private/public/story/",
      ),
    ).toBe(false);
  });
});
