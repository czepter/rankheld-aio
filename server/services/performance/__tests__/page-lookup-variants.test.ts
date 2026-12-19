import { describe, expect, it } from "vitest";

import { pageLookupVariants } from "#server/services/performance/search-performance-bing";

describe("pageLookupVariants", () => {
  it("adds the other scheme, a lower case host and the slash spellings", () => {
    const variants = pageLookupVariants("https://Example.com/a");
    expect(variants).toEqual(
      expect.arrayContaining([
        "https://Example.com/a",
        "https://example.com/a",
        "http://example.com/a",
        "http://example.com/a/",
        "https://example.com/a/",
      ]),
    );
  });
});
