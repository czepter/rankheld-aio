import { describe, expect, it } from "vitest";

import {
  AI_VISIBILITY_MAX_ANSWER_LENGTH,
  AI_VISIBILITY_MAX_SOURCES,
} from "~~/shared/utils/ai-visibility";

import {
  sanitizeAnswerText,
  sanitizeSources,
  sanitizeText,
  sanitizeUrl,
} from "../sanitize";

describe("sanitizeText", () => {
  it("drops control characters and bidi overrides, keeps line breaks", () => {
    expect(sanitizeText("a\u0000b\u001bc\u202Ed\r\ne\tf", 100)).toBe(
      "abcd\ne\tf",
    );
  });

  it("caps by character without cutting one in half", () => {
    expect(sanitizeText("ab😀cd", 3)).toBe("ab😀");
    expect(
      sanitizeAnswerText("x".repeat(AI_VISIBILITY_MAX_ANSWER_LENGTH + 5)),
    ).toHaveLength(AI_VISIBILITY_MAX_ANSWER_LENGTH);
  });
});

describe("sanitizeUrl", () => {
  it.each([
    "javascript:alert(1)",
    "data:text/html,x",
    "file:///etc/passwd",
    "/relative",
    "",
    `https://example.com/${"a".repeat(3000)}`,
  ])("refuses %j", (url) => {
    expect(sanitizeUrl(url)).toBeNull();
  });

  it("keeps http and https", () => {
    expect(sanitizeUrl("https://example.com/a")).toBe("https://example.com/a");
  });
});

describe("sanitizeSources", () => {
  it("keeps web sources, takes the domain from the URL and caps the list", () => {
    const sources = sanitizeSources([
      { url: "javascript:alert(1)", title: "x", domain: "example.com" },
      { url: "https://a.de/x", title: "T".repeat(500), domain: "lie.com" },
      ...Array.from({ length: 80 }, (_, index) => ({
        url: `https://b.de/${index}`,
        title: "t",
        domain: "b.de",
      })),
    ]);
    expect(sources).toHaveLength(AI_VISIBILITY_MAX_SOURCES);
    expect(sources[0]).toMatchObject({ url: "https://a.de/x", domain: "a.de" });
    expect(sources[0]!.title).toHaveLength(300);
  });
});
