import { describe, expect, it } from "vitest";

import { germanT } from "../../../app/test/locale-t";
import {
  DASH,
  formatCls,
  formatDensity,
  formatMs,
  formatPaa,
  formatRank,
  formatReviews,
  formatTtfb,
  orDash,
} from "../page-comparison-format";

describe("page comparison formatters", () => {
  it("prints CLS with two decimals", () => {
    expect(formatCls(0.04)).toBe("0,04");
    expect(formatCls(0.2)).toBe("0,20");
  });

  it("prints reviews as count and average, none as null", () => {
    expect(formatReviews({ count: 47, ratingValue: 4.9 })).toBe("47 · Ø 4,9");
    expect(formatReviews({ count: 12, ratingValue: null })).toBe("12");
    expect(formatReviews({ count: 0, ratingValue: null })).toBeNull();
  });

  it("prints the matched questions", () => {
    expect(formatPaa({ matched: 0, total: 4 }, germanT)).toBe("0 von 4");
  });

  it("prints a rank or a dash", () => {
    expect(formatRank(19)).toBe("19");
    expect(formatRank(null)).toBe(DASH);
  });

  it("prints a density as a percentage", () => {
    expect(formatDensity(0.007)).toBe("0,7 %");
    expect(formatDensity(0.0125)).toBe("1,3 %");
  });

  it("prints milliseconds, and the first byte in seconds", () => {
    expect(formatMs(410)).toBe("410 ms");
    expect(formatMs(1234)).toBe("1.234 ms");
    expect(formatTtfb(600)).toBe("0,6 s");
  });

  it("puts a dash where a value is missing", () => {
    const ms = orDash(formatMs);
    expect(ms(120)).toBe("120 ms");
    expect(ms(null)).toBe(DASH);
    expect(ms(undefined)).toBe(DASH);
  });
});
