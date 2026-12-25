import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  auditRuns,
  onpageDaily,
  projectSitemaps,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import { listAuditRuns } from "#server/services/audit/runs";
import { getProjectOnpageTrend } from "#server/services/performance/onpage-trend";
import { getProjectPagesTechnicalOverview } from "#server/services/performance/pages-list";
import { newShareToken } from "#server/services/share/token";
import { getSitemapsReport } from "#server/services/sitemaps/report";
import {
  detectSitemapUrls,
  inspectSitemapUrl,
} from "#server/utils/sitemap-detection";
import {
  callEndpointWithResponse,
  installNitroGlobals,
} from "#server/test/endpoint";
import {
  makeCwvRun,
  makePage,
  makeProject,
  makeProjectShareLink,
  makeSitemapFetchEvent,
  makeSitemapUrlMembershipEvent,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { onpageStrip, problemTypes, sitemapRows } from "~/utils/onpage-section";
import { measuredRun } from "~/utils/onpage-lighthouse";

import type { ShareOnpageData, SharePayload } from "~~/shared/types/share";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));
vi.mock("#server/utils/sitemap-detection", () => ({
  detectSitemapUrls: vi.fn(),
  inspectSitemapUrl: vi.fn(),
}));

type Handler = Parameters<typeof callEndpointWithResponse>[0];
let route: Handler;

beforeAll(async () => {
  route = (await import("../[token].get")).default;
});

const fetchSpy = vi.fn();

beforeEach(async () => {
  await getRedis().flushdb();
  vi.mocked(detectSitemapUrls).mockReset().mockResolvedValue([]);
  vi.mocked(inspectSitemapUrl).mockReset();
  vi.stubGlobal("fetch", fetchSpy.mockReset());
});

const DAY_MS = 86_400_000;
const at = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY_MS);
const day = (daysAgo: number) => at(daysAgo).toISOString().slice(0, 10);

async function setup(periodDays?: 365) {
  const owner = (
    await makeUser({ id: "so-owner", email: "so-secret@example.com" })
  ).id;
  const project = await makeProject({
    userId: owner,
    cuid: "so-project",
    name: "Secret Project Name",
  });
  const { token, sha256 } = newShareToken();
  await makeProjectShareLink({
    projectId: project.id,
    tokenSha256: sha256,
    view: "project",
    areas: ["onpage"],
    periodDays,
  });
  const get = async () => {
    const response = await callEndpointWithResponse<SharePayload>(route, {
      method: "GET",
      params: { token },
    });
    expect(response.statusCode).toBe(200);
    const payload = response.body;
    if (payload.view !== "project" || payload.data.area !== "onpage") {
      throw new Error("not the onpage area");
    }
    return {
      text: JSON.stringify(payload),
      updatedAt: payload.updatedAt,
      from: payload.from,
      to: payload.to,
      onpage: payload.data.onpage,
    };
  };
  return { owner, project, get };
}

async function seed(projectId: number) {
  await db.insert(onpageDaily).values([
    {
      projectId,
      validForDate: day(10),
      pagesLive: 2,
      http3xx: 1,
      http4xx: 3,
      http5xx: 1,
      cwvGood: 1,
      cwvTotal: 2,
      sitemapCovered: 1,
      sitemapMissing: 1,
    },
    {
      projectId,
      validForDate: day(2),
      pagesLive: 3,
      http3xx: 1,
      http4xx: 1,
      http5xx: 0,
      cwvGood: 3,
      cwvTotal: 4,
      sitemapCovered: 3,
      sitemapMissing: 1,
    },
    /* Older than the 28 days of the link. */
    { projectId, validForDate: day(60), pagesLive: 99, http4xx: 99 },
  ]);

  const page = (path: string, statusCode: number) =>
    makePage({
      projectId,
      url: `https://example.com${path}`,
      statusCode,
      title: "Secret Page Title",
      cuid: `so-page${path.slice(1)}`,
    });
  const home = await page("/a", 200);
  await page("/b", 404);
  await page("/c", 500);
  await makeCwvRun({
    projectId,
    pageId: home.id,
    capturedAt: at(3),
    lcp: 3,
  });

  const sitemapId = "https://example.com/sitemap.xml";
  const ignored = "https://example.com/sitemap-old.xml";
  for (const [id, urlCount] of [
    [sitemapId, 4],
    [ignored, 9],
  ] as const) {
    await makeSitemapFetchEvent({
      projectId,
      sitemapId: id,
      capturedAt: at(1),
      urlCount,
    });
  }
  await makeSitemapUrlMembershipEvent({
    projectId,
    sitemapId,
    pageUrl: "https://example.com/a",
    capturedAt: at(1),
  });
  await db
    .insert(projectSitemaps)
    .values({ projectId, url: ignored, state: "ignored" });

  const averages = (performance: number) => ({
    performance,
    accessibility: performance + 1,
    bestPractices: performance + 2,
    seo: performance + 3,
    lcp: 1,
    cls: 0,
    tbt: 1,
    fcp: 1,
    speedIndex: 1,
    good: 1,
    measured: 1,
  });
  const run = (
    cuid: string,
    daysAgo: number,
    status: "completed" | "running",
    mobile: number,
  ) => ({
    cuid,
    projectId,
    status,
    trigger: "manual" as const,
    options: {
      startUrl: "https://example.com/",
      maxPages: 100,
      lighthouse: "auto" as const,
      renderJavascript: false,
      excludePaths: [],
    },
    startUrl: "https://example.com/",
    createdAt: at(daysAgo),
    summary: {
      lighthouse: {
        done: 2,
        failed: 0,
        pending: 0,
        averages: { mobile: averages(mobile), desktop: averages(90) },
      },
    } as never,
  });
  await db
    .insert(auditRuns)
    .values([
      run("so-run-old", 20, "completed", 50),
      run("so-run-new", 4, "completed", 70),
    ]);
}

describeIntegration("shared OnPage area", () => {
  it("answers the figures of the app and nothing else", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      await seed(w.project.id);
      const result = await w.get();
      const data: ShareOnpageData = result.onpage;

      expect(data).toEqual({
        pagesLive: { value: 3, compared: 3, previous: 2 },
        httpErrors: { value: 1, compared: 1, previous: 4 },
        cwvGoodPct: { value: 75, compared: 75, previous: 50 },
        sitemapCoveragePct: { value: 75, compared: 75, previous: 50 },
        comparedOn: day(10),
        lighthouse: {
          measuredOn: day(4),
          device: "mobile",
          performance: 70,
          accessibility: 71,
          bestPractices: 72,
          seo: 73,
        },
        status: [
          { date: day(10), http3xx: 1, http4xx: 3, http5xx: 1 },
          { date: day(2), http3xx: 1, http4xx: 1, http5xx: 0 },
        ],
        cwv: expect.any(Array),
        problems: expect.any(Array),
        /* The ignored sitemap stays off the public page, on purpose. */
        sitemaps: [
          {
            path: "/sitemap.xml",
            urls: 4,
            readOn: day(1),
            state: "warning",
          },
        ],
      });
      expect(result.updatedAt).toBe(`${day(1)}T00:00:00.000Z`);

      const filters = {
        country: "all",
        startDate: result.from,
        endDate: result.to,
        compare: "previous" as const,
      };
      const [trend, technical, sitemaps, audit] = await Promise.all([
        getProjectOnpageTrend(w.owner, "so-project", filters),
        getProjectPagesTechnicalOverview(w.owner, "so-project", filters),
        getSitemapsReport(w.owner, "so-project"),
        listAuditRuns(w.owner, "so-project", { limit: 20 }),
      ]);
      const strip = onpageStrip({
        t: (key) => key,
        trendState: "ready",
        trend,
        pagesState: "ready",
        pages: technical.pages,
      });
      for (const key of ["pagesLive", "httpErrors"] as const) {
        expect(strip.find((kpi) => kpi.key === key)?.value).toBe(
          String(data[key].value),
        );
      }
      for (const key of ["cwvGoodPct", "sitemapCoveragePct"] as const) {
        expect(strip.find((kpi) => kpi.key === key)?.value).toBe(
          String(data[key].value),
        );
      }
      expect(data.cwv).toEqual(
        trend.trend
          .filter((point) => typeof point.cwvGoodPct === "number")
          .map((point) => ({ date: point.date, goodPct: point.cwvGoodPct })),
      );
      expect(data.problems.length).toBeGreaterThan(1);
      expect(data.problems).toEqual(
        problemTypes(technical.pages, (key) => key).map((type) => ({
          key: type.key,
          pages: type.count,
        })),
      );
      const appRows = sitemapRows(
        sitemaps.sitemaps.filter((row) => row.state !== "ignored"),
        "example.com",
        (key) => key,
      );
      expect(data.sitemaps.map((row) => row.path)).toEqual(
        appRows.map((row) => row.path),
      );
      expect(
        measuredRun(
          audit.runs.map((run) => ({
            ...run,
            createdAt: run.createdAt.toISOString(),
          })) as never,
        )?.cuid,
      ).toBe("so-run-new");

      for (const secret of [
        "so-project",
        "so-owner",
        "so-secret@example.com",
        "so-run",
        "so-page",
        "Secret",
        "sitemap-old",
        "projectId",
        "cuid",
      ]) {
        expect(result.text).not.toContain(secret);
      }
      expect(detectSitemapUrls).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  it("is empty for a project without data and reads nothing live", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      const result = await w.get();
      const none = { value: null, compared: null, previous: null };
      expect(result.onpage).toEqual({
        pagesLive: none,
        httpErrors: none,
        cwvGoodPct: none,
        sitemapCoveragePct: none,
        lighthouse: null,
        status: [],
        cwv: [],
        comparedOn: null,
        problems: [],
        sitemaps: [],
      });
      expect(result.updatedAt).toBeNull();
      expect(detectSitemapUrls).not.toHaveBeenCalled();
      expect(inspectSitemapUrl).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  it("looks no further back than the app and skips an unfinished audit", async () => {
    await withCleanDb(async () => {
      const w = await setup(365);
      await db.insert(onpageDaily).values(
        [120, 30, 2].map((daysAgo) => ({
          projectId: w.project.id,
          validForDate: day(daysAgo),
          pagesLive: daysAgo,
        })),
      );
      await db.insert(auditRuns).values({
        cuid: "so-run-live",
        projectId: w.project.id,
        status: "running",
        trigger: "manual",
        options: {
          startUrl: "https://example.com/",
          maxPages: 100,
          lighthouse: "auto",
          renderJavascript: false,
          excludePaths: [],
        },
        startUrl: "https://example.com/",
        summary: { lighthouse: { averageScore: { mobile: 40 } } } as never,
      });
      const result = await w.get();
      expect(result.onpage.pagesLive).toEqual({
        value: 2,
        compared: 2,
        previous: 30,
      });
      expect(result.onpage.comparedOn).toBe(day(30));
      expect(result.onpage.status.map((row) => row.date)).toEqual([
        day(30),
        day(2),
      ]);
      expect(result.onpage.lighthouse).toBeNull();
    });
  });

  it.each([
    [
      "averages",
      {
        averages: {
          desktop: {
            performance: 90,
            accessibility: 91,
            bestPractices: 92,
            seo: 93,
          },
        },
      },
      [90, 91, 92, 93],
    ],
    [
      "the older score field",
      { averageScore: { desktop: 80 } },
      [80, null, null, null],
    ],
  ] as const)(
    "falls back to the desktop Lighthouse run from %s",
    async (_name, lighthouse, expected) => {
      await withCleanDb(async () => {
        const w = await setup();
        await db.insert(auditRuns).values({
          cuid: "so-run-desktop",
          projectId: w.project.id,
          status: "completed",
          trigger: "manual",
          options: {
            startUrl: "https://example.com/",
            maxPages: 100,
            lighthouse: "auto",
            renderJavascript: false,
            excludePaths: [],
          },
          startUrl: "https://example.com/",
          createdAt: at(1),
          summary: { lighthouse } as never,
        });
        const [performance, accessibility, bestPractices, seo] = expected;
        expect((await w.get()).onpage.lighthouse).toEqual({
          measuredOn: day(1),
          device: "desktop",
          performance,
          accessibility,
          bestPractices,
          seo,
        });
      });
    },
  );

  it("does not look for sitemaps when pages exist but no fetch was stored", async () => {
    await withCleanDb(async () => {
      const w = await setup();
      await makePage({
        projectId: w.project.id,
        url: "https://example.com/a",
        statusCode: 200,
      });
      const result = await w.get();
      /* The app computes today's snapshot before the first rollup. */
      expect(result.onpage.pagesLive.previous).toBeNull();
      expect(result.onpage.comparedOn).toBeNull();
      expect(result.onpage.sitemaps).toEqual([]);
      expect(detectSitemapUrls).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });
});
