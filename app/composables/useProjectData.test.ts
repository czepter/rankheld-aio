import { describe, expect, it } from "vitest";
import { normalizePagesSummary } from "./useProjectData";
import type { PageRow, PagesSummary } from "./useProjectData";

describe("normalizePagesSummary", () => {
  const pages: PageRow[] = [
    {
      id: "page-home",
      url: "https://50mm-freunde.de/",
      clicks: 18,
      impressions: 690,
      ctr: 2.61,
      position: 29.3,
    },
    {
      id: "page-top-10",
      url: "https://50mm-freunde.de/top-10/",
      clicks: 3,
      impressions: 76,
      ctr: 3.95,
      position: 6.6,
    },
  ];

  it("keeps the API summary when it is present", () => {
    const summary: PagesSummary = {
      top10Pages: 8,
      totalDiscoveredPages: 26,
      httpStatusDistribution: {
        "2xx": 20,
        "3xx": 3,
        "4xx": 2,
        "5xx": 1,
        unknown: 0,
      },
    };

    expect(normalizePagesSummary(summary, pages)).toEqual(summary);
  });

  it("derives a non-empty fallback from loaded page rows", () => {
    expect(normalizePagesSummary(undefined, pages)).toEqual({
      top10Pages: 1,
      totalDiscoveredPages: 2,
      httpStatusDistribution: {
        "2xx": 0,
        "3xx": 0,
        "4xx": 0,
        "5xx": 0,
        unknown: 2,
      },
    });
  });
});
