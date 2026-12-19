import { describe, expect, it } from "vitest";

import { lighthouseLight, lightClass } from "../page-comparison-lighthouse";

describe("lighthouseLight", () => {
  it("grades scores at 90 and 50", () => {
    expect(lighthouseLight("performance", 90)).toBe("g");
    expect(lighthouseLight("seo", 89)).toBe("y");
    expect(lighthouseLight("accessibility", 50)).toBe("y");
    expect(lighthouseLight("bestPractices", 49)).toBe("r");
  });

  it("grades LCP in seconds", () => {
    expect(lighthouseLight("lcp", 2.5)).toBe("g");
    expect(lighthouseLight("lcp", 3.9)).toBe("y");
    expect(lighthouseLight("lcp", 4)).toBe("y");
    expect(lighthouseLight("lcp", 5.2)).toBe("r");
  });

  it("grades CLS and TBT", () => {
    expect(lighthouseLight("cls", 0.1)).toBe("g");
    expect(lighthouseLight("cls", 0.21)).toBe("y");
    expect(lighthouseLight("cls", 0.3)).toBe("r");
    expect(lighthouseLight("tbt", 120)).toBe("g");
    expect(lighthouseLight("tbt", 410)).toBe("y");
    expect(lighthouseLight("tbt", 890)).toBe("r");
  });

  it("has no light for the rest or for a missing value", () => {
    expect(lighthouseLight("ttfb", 600)).toBeNull();
    expect(lighthouseLight("totalByteWeight", 1)).toBeNull();
    expect(lighthouseLight("requestCount", 80)).toBeNull();
    expect(lighthouseLight("lcp", null)).toBeNull();
  });

  it("maps a light to a token class", () => {
    expect(lightClass("g")).toBe("bg-green");
    expect(lightClass("y")).toBe("bg-amber");
    expect(lightClass("r")).toBe("bg-red");
    expect(lightClass(null)).toBe("bg-grey-series");
  });
});
