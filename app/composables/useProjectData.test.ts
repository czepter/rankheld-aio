import { computed, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PageRow, PagesSummary } from "./useProjectData";
import { normalizePagesSummary, useProjectData } from "./useProjectData";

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

describe("useProjectData performance summary", () => {
  beforeEach(() => {
    vi.stubGlobal("computed", computed);
    vi.stubGlobal("isVisualPrototypeMode", () => false);
    vi.stubGlobal("useRoute", () => ({ query: {} }));
    vi.stubGlobal("useRuntimeConfig", () => ({
      public: { visualPrototypeBypass: false },
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("uses API-provided KPI deltas instead of static prototype values", async () => {
    vi.stubGlobal(
      "useAsyncData",
      async (_key: string, handler: () => unknown) => {
        const value = await handler();
        return { data: ref(value) };
      },
    );
    vi.stubGlobal("$fetch", async (url: string) => {
      if (url === "/api/projects") {
        return {
          projects: [
            {
              id: "project-1",
              name: "Project 1",
              domain: "example.com",
              clicks: 0,
              impressions: 0,
              avgPosition: 0,
              avgCtr: 0,
              verifiedAt: "2026-06-01T00:00:00.000Z",
            },
          ],
        };
      }

      if (url.startsWith("/api/projects/project-1/overview")) {
        return {
          totalClicks: 125,
          queryClicks: 125,
          anonymizedQueryClicks: 0,
          totalImpressions: 2500,
          avgCtr: 0.05,
          avgPosition: 12.3,
          clicksDeltaPercent: 25,
          impressionsDeltaPercent: -12.5,
          ctrDeltaPoints: 1.2,
          positionDelta: -3.4,
          topQueries: [],
          topPages: [],
          trend: [],
        };
      }

      if (url.startsWith("/api/projects/project-1/queries")) {
        return { queries: [] };
      }

      if (url.startsWith("/api/projects/project-1/pages")) {
        return {
          pages: [],
          summary: {
            top10Pages: 0,
            totalDiscoveredPages: 0,
            httpStatusDistribution: {
              "2xx": 0,
              "3xx": 0,
              "4xx": 0,
              "5xx": 0,
              unknown: 0,
            },
          },
        };
      }

      if (url === "/api/projects/project-1/cwv") {
        return { cwvData: [] };
      }

      if (url === "/api/projects/project-1/sitemaps") {
        return { sitemaps: [] };
      }

      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const { performanceSummary } = await useProjectData("project-1", {
      searchType: "web",
      country: "all",
      device: "all",
      startDate: "2025-12-02",
      endDate: "2026-06-01",
      compare: "previous",
    });

    expect(performanceSummary.value).toMatchObject({
      clicksDelta: "+25,0 %",
      impressionsDelta: "-12,5 %",
      ctrDelta: "+1,2 pp",
      positionDelta: "-3,4",
    });
  });
});
