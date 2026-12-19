import { describe, expect, it } from "vitest";

import type { LighthouseFailedAudit } from "~~/shared/types/lighthouse";
import {
  countByCategory,
  formatBytes,
  formatLighthouseDuration,
  formatMetric,
  formatMetricSavings,
  formatSaving,
  isTimeout,
  mergeFindings,
  plainDescription,
  scoreRating,
} from "../lighthouse";

const audit = (
  id: string,
  over: Partial<LighthouseFailedAudit> = {},
): LighthouseFailedAudit => ({
  id,
  category: "performance",
  title: id,
  description: "",
  score: 0,
  displayValue: null,
  savingsMs: null,
  savingsBytes: null,
  metricSavings: null,
  ...over,
});

const group = (...audits: LighthouseFailedAudit[]) => [
  { category: "performance" as const, audits },
];

describe("lighthouse formatting", () => {
  it("words time and weight savings", () => {
    expect(formatLighthouseDuration(1200)).toBe("1,2 s");
    expect(formatLighthouseDuration(904)).toBe("900 ms");
    expect(formatBytes(340 * 1024)).toBe("340 KB");
    expect(formatBytes(1229 * 1024)).toBe("1,2 MB");
    expect(formatSaving({ savingsMs: 1200, savingsBytes: 5000 })).toBe("1,2 s");
    expect(formatSaving({ savingsMs: 0, savingsBytes: 340 * 1024 })).toBe(
      "340 KB",
    );
    expect(formatSaving({ savingsMs: null, savingsBytes: null })).toBeNull();
  });

  it("formats each metric in its own unit", () => {
    expect(formatMetric("lcp", 3.9)).toBe("3,9 s");
    expect(formatMetric("cls", 0.05)).toBe("0,05");
    expect(formatMetric("tbt", 441)).toBe("441 ms");
    expect(formatMetric("speedIndex", 4200)).toBe("4,2 s");
    expect(formatMetric("ttfb", 610)).toBe("610 ms");
  });

  it("rates a score like Lighthouse does", () => {
    expect([90, 89, 50, 49].map(scoreRating)).toEqual([
      "good",
      "needs-improvement",
      "needs-improvement",
      "poor",
    ]);
  });

  it("lists the savings per metric", () => {
    const about = (value: string) => `ca. ${value}`;
    expect(formatMetricSavings({ FCP: 1200, LCP: 900, TBT: 0 }, about)).toBe(
      "FCP ca. 1,2 s · LCP ca. 900 ms",
    );
    expect(formatMetricSavings(null, about)).toBeNull();
  });

  it("strips reading links from a description", () => {
    expect(
      plainDescription(
        "Images should use `alt`. See [the guide](https://a). [Learn more](https://b).",
      ),
    ).toBe("Images should use alt. See the guide.");
  });

  it("tells a timeout apart", () => {
    expect(isTimeout("Navigation timeout of 150000 ms exceeded")).toBe(true);
    expect(isTimeout("BROWSERLESS_NOT_CONFIGURED")).toBe(false);
  });

  it("merges both devices and sorts by the larger saving", () => {
    const merged = mergeFindings({
      mobile: group(
        audit("small", { savingsMs: 100 }),
        audit("both", { savingsMs: 500 }),
      ),
      desktop: group(
        audit("both", { savingsMs: 2000 }),
        audit("weight", { savingsBytes: 9000 }),
      ),
    });
    expect(merged.map((finding) => finding.id)).toEqual([
      "both",
      "small",
      "weight",
    ]);
    expect(merged[1]?.desktop).toBeNull();
    expect(countByCategory(merged).performance).toBe(3);
  });
});
