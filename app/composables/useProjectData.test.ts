import { computed, ref, toValue } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MaybeRefOrGetter } from "vue";
import type { ProjectPageListItem, PagesSummary } from "./useProjectData";
import { normalizePagesSummary, useProjectData } from "./useProjectData";

describe("normalizePagesSummary", () => {
  const pages: ProjectPageListItem[] = [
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
      // Non-zero on purpose: this case asserts the API summary is passed
      // through untouched, so the field spec 6.3 finding 2 added has to be
      // one the fallback branch would NOT have produced.
      unattributed: { rows: 4, clicks: 42, impressions: 420 },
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
      // The fallback reconstructs a summary from page rows alone, so it cannot
      // know what the server dropped. Zero here is "not measured", which is the
      // only honest value — not a claim that nothing was dropped.
      unattributed: { rows: 0, clicks: 0, impressions: 0 },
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

describe("useProjectData without an overview answer", () => {
  beforeEach(() => {
    vi.stubGlobal("computed", computed);
    vi.stubGlobal("isVisualPrototypeMode", () => false);
    vi.stubGlobal("useRoute", () => ({ query: {} }));
    vi.stubGlobal(
      "useAsyncData",
      async (_key: unknown, handler: () => unknown) => ({
        data: ref(await handler()),
      }),
    );
    vi.stubGlobal("$fetch", async (url: string) => {
      if (url === "/api/projects") return { projects: [] };
      // What a failed request leaves behind: the null default.
      if (url.includes("/overview")) return null;
      if (url.includes("/queries")) return { queries: [] };
      if (url.includes("/pages")) return { pages: [], summary: undefined };
      return { sitemaps: [] };
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["project-1", undefined])(
    "shows no invented change (project %s)",
    async (projectId) => {
      const { performanceSummary } = await useProjectData(projectId);

      expect(performanceSummary.value).toMatchObject({
        clicksDelta: "—",
        impressionsDelta: "—",
        ctrDelta: "—",
        positionDelta: "—",
      });
    },
  );
});

describe("useProjectData cache keys", () => {
  beforeEach(() => {
    vi.stubGlobal("computed", computed);
    vi.stubGlobal("isVisualPrototypeMode", () => false);
    vi.stubGlobal("useRoute", () => ({ query: {} }));
    vi.stubGlobal("useRuntimeConfig", () => ({
      public: { visualPrototypeBypass: false },
    }));
    vi.stubGlobal("$fetch", async (url: string) => {
      if (url === "/api/projects") return { projects: [] };
      if (url.includes("/overview")) return null;
      if (url.includes("/queries")) return { queries: [] };
      if (url.includes("/pages")) return { pages: [], summary: undefined };
      if (url.includes("/sitemaps")) return { sitemaps: [] };
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const collectKeys = async (filters: MaybeRefOrGetter<unknown>) => {
    const keys: string[] = [];
    vi.stubGlobal(
      "useAsyncData",
      async (key: unknown, handler: () => unknown) => {
        keys.push(String(toValue(key)));
        const value = await handler();
        return { data: ref(value) };
      },
    );

    await useProjectData(
      "project-1",
      filters as Parameters<typeof useProjectData>[1],
    );

    return keys;
  };

  it("scopes filter-dependent cache keys to the active date range", async () => {
    const threeMonth = {
      country: "all",
      startDate: "2026-03-07",
      endDate: "2026-06-06",
      compare: "previous",
    };
    const sixMonth = { ...threeMonth, startDate: "2025-12-07" };

    const threeMonthKeys = await collectKeys(threeMonth);
    const sixMonthKeys = await collectKeys(sixMonth);

    const overview3 = threeMonthKeys.find((key) => key.includes(":overview"));
    const overview6 = sixMonthKeys.find((key) => key.includes(":overview"));

    // Different date ranges must not collide on the same useAsyncData entry,
    // otherwise the chart shows data fetched for a different selected range
    // than the menu/route currently reflect.
    expect(overview3).toBeDefined();
    expect(overview6).toBeDefined();
    expect(overview3).not.toBe(overview6);

    for (const resource of ["queries", "pages"]) {
      const k3 = threeMonthKeys.find((key) => key.includes(`:${resource}`));
      const k6 = sixMonthKeys.find((key) => key.includes(`:${resource}`));
      expect(k3).not.toBe(k6);
    }
  });

  it("keeps filter-independent resources on stable cache keys", async () => {
    const threeMonthKeys = await collectKeys({
      country: "all",
      startDate: "2026-03-07",
      endDate: "2026-06-06",
      compare: "previous",
    });
    const sixMonthKeys = await collectKeys({
      country: "all",
      startDate: "2025-12-07",
      endDate: "2026-06-06",
      compare: "previous",
    });

    for (const resource of ["sitemaps"]) {
      const k3 = threeMonthKeys.find((key) => key.includes(`:${resource}`));
      const k6 = sixMonthKeys.find((key) => key.includes(`:${resource}`));
      expect(k3).toBeDefined();
      expect(k3).toBe(k6);
    }
  });
});

describe("useProjectData request status", () => {
  beforeEach(() => {
    vi.stubGlobal("computed", computed);
    vi.stubGlobal("isVisualPrototypeMode", () => false);
    vi.stubGlobal("useRoute", () => ({ query: {} }));
    /* Like Nuxt: a failed request leaves the default and the status "error". */
    vi.stubGlobal(
      "useAsyncData",
      async (
        _key: unknown,
        handler: () => unknown,
        options: { default: () => unknown },
      ) => {
        try {
          return { data: ref(await handler()), status: ref("success") };
        } catch {
          return { data: ref(options.default()), status: ref("error") };
        }
      },
    );
    vi.stubGlobal("$fetch", async (url: string) => {
      if (url === "/api/projects") return { projects: [] };
      if (url.includes("/queries")) throw new Error("500");
      if (url.includes("/overview")) return null;
      if (url.includes("/pages")) return { pages: [], summary: undefined };
      return { sitemaps: [] };
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports a failed feed as failed, not as an empty answer", async () => {
    const result = await useProjectData("project-1");

    expect(result.queries.value).toEqual([]);
    expect(result.queriesStatus.value).toBe("error");
    expect(result.pagesStatus.value).toBe("success");
    expect(result.sitemapsStatus.value).toBe("success");
    expect(result.projectsStatus.value).toBe("success");
  });

  it("requests no project feeds without a project", async () => {
    const result = await useProjectData();

    expect(result.projectsStatus.value).toBe("success");
    expect(result.queriesStatus.value).toBe("idle");
  });
});

describe("useProjectData feed selection", () => {
  let fetchedUrls: string[];
  let registeredKeys: string[];

  beforeEach(() => {
    fetchedUrls = [];
    registeredKeys = [];
    vi.stubGlobal("computed", computed);
    vi.stubGlobal("isVisualPrototypeMode", () => false);
    vi.stubGlobal("useRoute", () => ({ query: {} }));
    vi.stubGlobal(
      "useAsyncData",
      async (key: unknown, handler: () => unknown) => {
        registeredKeys.push(String(toValue(key)));
        const value = await handler();
        return { data: ref(value), status: ref("success") };
      },
    );
    vi.stubGlobal("$fetch", async (url: string) => {
      fetchedUrls.push(url);
      if (url === "/api/projects") {
        return {
          projects: [
            {
              id: "project-1",
              name: "Project 1",
              domain: "example.com",
              clicks: 10,
              impressions: 100,
              avgPosition: 5,
              avgCtr: 10,
              verifiedAt: "2026-06-01T00:00:00.000Z",
            },
          ],
        };
      }
      if (url.startsWith("/api/projects/project-1/overview")) {
        return {
          totalClicks: 10,
          queryClicks: 10,
          anonymizedQueryClicks: 0,
          unattributedPageClicks: 0,
          totalImpressions: 100,
          avgCtr: 0.1,
          avgPosition: 5,
          clicksDeltaPercent: null,
          impressionsDeltaPercent: null,
          ctrDeltaPoints: null,
          positionDelta: null,
          topQueries: [],
          topPages: [],
          trend: [],
        };
      }
      if (url.startsWith("/api/projects/project-1/queries")) {
        return {
          queries: [
            {
              id: "query-1",
              query: "rankheld",
              firstSeenDate: null,
              lastSeenDate: null,
              targetPage: null,
              targetStatus: "unset",
              clicks: 5,
              impressions: 50,
              ctr: 10,
              position: 3,
              change: 0,
            },
          ],
        };
      }
      if (url.startsWith("/api/projects/project-1/pages")) {
        return {
          pages: [
            {
              id: "page-1",
              url: "https://example.com/",
              clicks: 5,
              impressions: 50,
              ctr: 10,
              position: 3,
            },
          ],
          summary: {
            top10Pages: 1,
            totalDiscoveredPages: 1,
            httpStatusDistribution: {
              "2xx": 1,
              "3xx": 0,
              "4xx": 0,
              "5xx": 0,
              unknown: 0,
            },
            unattributed: { rows: 0, clicks: 0, impressions: 0 },
          },
        };
      }
      if (url === "/api/projects/project-1/sitemaps") {
        return {
          sitemaps: [
            {
              cuid: "sm-1",
              url: "https://example.com/sitemap.xml",
              submitted: "2026-06-01",
              discovered: 10,
              indexed: 10,
              status: "ok",
            },
          ],
        };
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fetches only the requested pages feed and returns idle defaults for omitted feeds", async () => {
    const result = await useProjectData(
      "project-1",
      { startDate: "2026-05-01", endDate: "2026-06-01" },
      { feeds: ["pages"] },
    );

    expect(fetchedUrls).toEqual([
      "/api/projects",
      "/api/projects/project-1/pages?startDate=2026-05-01&endDate=2026-06-01",
    ]);
    expect(registeredKeys).toEqual([
      "project-data:projects",
      "project-data:project-1:pages?startDate=2026-05-01&endDate=2026-06-01",
    ]);
    expect(result.pages.value).toHaveLength(1);
    expect(result.pagesSummary.value.totalDiscoveredPages).toBe(1);
    expect(result.pagesStatus.value).toBe("success");
    expect(result.queries.value).toEqual([]);
    expect(result.queriesStatus.value).toBe("idle");
    expect(result.sitemaps.value).toEqual([]);
    expect(result.sitemapsStatus.value).toBe("idle");
    expect(result.overview.value).toBeNull();
    expect(result.project.value?.domain).toBe("example.com");
  });

  it("fetches only the requested queries feed", async () => {
    const result = await useProjectData(
      "project-1",
      { startDate: "2026-05-01", endDate: "2026-06-01" },
      { feeds: ["queries"] },
    );

    expect(fetchedUrls).toEqual([
      "/api/projects",
      "/api/projects/project-1/queries?startDate=2026-05-01&endDate=2026-06-01",
    ]);
    expect(result.queries.value).toHaveLength(1);
    expect(result.queriesStatus.value).toBe("success");
    expect(result.pages.value).toEqual([]);
    expect(result.pagesStatus.value).toBe("idle");
    expect(result.sitemapsStatus.value).toBe("idle");
    expect(result.overview.value).toBeNull();
  });

  it("fetches only sitemaps while keeping the exact refreshNuxtData cache key", async () => {
    const result = await useProjectData("project-1", undefined, {
      feeds: ["sitemaps"],
    });

    expect(fetchedUrls).toEqual([
      "/api/projects",
      "/api/projects/project-1/sitemaps",
    ]);
    expect(registeredKeys).toEqual([
      "project-data:projects",
      "project-data:project-1:sitemaps",
    ]);
    expect(result.sitemaps.value).toHaveLength(1);
    expect(result.sitemapsStatus.value).toBe("success");
    expect(result.queriesStatus.value).toBe("idle");
    expect(result.pagesStatus.value).toBe("idle");
    expect(result.overview.value).toBeNull();
  });

  it("fetches zero project feeds when feeds is empty while still resolving project", async () => {
    const result = await useProjectData("project-1", undefined, { feeds: [] });

    expect(fetchedUrls).toEqual(["/api/projects"]);
    expect(registeredKeys).toEqual(["project-data:projects"]);
    expect(result.project.value?.domain).toBe("example.com");
    expect(result.queries.value).toEqual([]);
    expect(result.pages.value).toEqual([]);
    expect(result.pagesSummary.value).toEqual({
      top10Pages: 0,
      totalDiscoveredPages: 0,
      httpStatusDistribution: {
        "2xx": 0,
        "3xx": 0,
        "4xx": 0,
        "5xx": 0,
        unknown: 0,
      },
      unattributed: { rows: 0, clicks: 0, impressions: 0 },
    });
    expect(result.sitemaps.value).toEqual([]);
    expect(result.overview.value).toBeNull();
    expect(result.queriesStatus.value).toBe("idle");
    expect(result.pagesStatus.value).toBe("idle");
    expect(result.sitemapsStatus.value).toBe("idle");
  });

  it("fetches all four project feeds when feeds option is omitted", async () => {
    const result = await useProjectData("project-1");

    expect(fetchedUrls).toEqual([
      "/api/projects",
      "/api/projects/project-1/overview",
      "/api/projects/project-1/queries",
      "/api/projects/project-1/pages",
      "/api/projects/project-1/sitemaps",
    ]);
    expect(result.overview.value).not.toBeNull();
    expect(result.queries.value).toHaveLength(1);
    expect(result.pages.value).toHaveLength(1);
    expect(result.sitemaps.value).toHaveLength(1);
  });
});
