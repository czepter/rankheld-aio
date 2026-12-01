// The rollup is the only source the OnPage chart has, so its arithmetic and
// its idempotency are both load-bearing: the cron is expected to re-run for a
// day after a late crawl, and a second run must correct that day, not double
// it.

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  buildOnpageDailySnapshot,
  runOnpageRollup,
} from "#server/services/pages/onpage-rollup";
import * as onpageDailyRepo from "#server/repositories/onpage-daily.repo";
import {
  makeCwvRun,
  makePage,
  makePageStateEvent,
  makeSitemapUrlMembershipEvent,
  makeProject,
  makeUser,
  FIXED_NOW,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

// Fixtures are stamped at FIXED_NOW, but the lookback windows read the wall
// clock — without a frozen Date this test rots once FIXED_NOW ages out.
beforeEach(() => {
  vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const DATE = "2026-08-26";

const seedProject = async (suffix: string) => {
  const owner = await makeUser({ id: `rollup-owner-${suffix}` });
  return makeProject({
    userId: owner.id,
    cuid: `rollup-project-${suffix}`,
    rootUrl: "https://rollup.example.com",
  });
};

describeIntegration("onpage daily rollup", () => {
  it("splits pages by HTTP bucket and lifecycle", async () => {
    await withCleanDb(async () => {
      const project = await seedProject("buckets");

      for (const [slug, statusCode] of [
        ["ok-1", 200],
        ["ok-2", 200],
        ["moved", 301],
        ["gone", 404],
        ["broken", 500],
        ["uncrawled", null],
      ] as const) {
        await makePage({
          projectId: project.id,
          cuid: `page-${slug}`,
          url: `https://rollup.example.com/${slug}`,
          firstSeenDate: "2026-01-01",
          statusCode,
        });
      }

      const snapshot = await buildOnpageDailySnapshot(project.id, DATE);

      expect(snapshot.http2xx).toBe(2);
      expect(snapshot.http3xx).toBe(1);
      expect(snapshot.http4xx).toBe(1);
      expect(snapshot.http5xx).toBe(1);
      expect(snapshot.httpUnknown).toBe(1);

      // 2xx counts as live; an unknown status is still pending a check; a 3xx
      // answers, so it is no longer unreachable (only 4xx and 5xx without
      // sitemap membership are) while still counting in http3xx.
      expect(snapshot.pagesLive).toBe(2);
      expect(snapshot.pagesPending).toBe(1);
      expect(snapshot.pagesUnreachable).toBe(2);
    });
  });

  it("judges a redirect's sitemap coverage by its target", async () => {
    await withCleanDb(async () => {
      const project = await seedProject("redirect-target");
      const base = "https://rollup.example.com";

      const target = await makePage({
        projectId: project.id,
        url: `${base}/target`,
        firstSeenDate: "2026-01-01",
        statusCode: 200,
      });
      const listedRedirect = await makePage({
        projectId: project.id,
        url: `${base}/moved`,
        firstSeenDate: "2026-01-01",
        statusCode: 301,
      });
      const unlistedRedirect = await makePage({
        projectId: project.id,
        url: `${base}/moved-nowhere`,
        firstSeenDate: "2026-01-01",
        statusCode: 301,
      });
      await makePageStateEvent({
        pageId: listedRedirect.id,
        projectId: project.id,
        statusCode: 301,
        finalUrl: `${base}/target/`,
      });
      await makePageStateEvent({
        pageId: unlistedRedirect.id,
        projectId: project.id,
        statusCode: 301,
        finalUrl: `${base}/elsewhere`,
      });
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: `${base}/sitemap.xml`,
        pageUrl: target.url,
        event: "added",
      });

      const snapshot = await buildOnpageDailySnapshot(project.id, DATE);

      // Target covered; the redirect to it is neither; the other redirect
      // leads somewhere unlisted and stays missing.
      expect(snapshot.sitemapCovered).toBe(1);
      expect(snapshot.sitemapMissing).toBe(1);
      expect(snapshot.sitemapOrphaned).toBe(0);
    });
  });

  it("keeps the CWV denominator instead of storing a percentage", async () => {
    await withCleanDb(async () => {
      const project = await seedProject("cwv");

      const good = await makePage({
        projectId: project.id,
        cuid: "page-cwv-good",
        url: "https://rollup.example.com/fast",
        firstSeenDate: "2026-01-01",
        statusCode: 200,
      });
      const poor = await makePage({
        projectId: project.id,
        cuid: "page-cwv-poor",
        url: "https://rollup.example.com/slow",
        firstSeenDate: "2026-01-01",
        statusCode: 200,
      });
      // Measured by nobody — must stay out of the denominator entirely.
      await makePage({
        projectId: project.id,
        cuid: "page-cwv-none",
        url: "https://rollup.example.com/unmeasured",
        firstSeenDate: "2026-01-01",
        statusCode: 200,
      });

      // NB: getLcpStatus thresholds LCP in SECONDS while getInpStatus uses
      // milliseconds (server/services/cwv/report.ts). Mixed units, but it is
      // the convention the whole app already stores and reads.
      await makeCwvRun({
        projectId: project.id,
        pageId: good.id,
        lcp: 1.8,
        inp: 120,
        cls: 0.04,
      });
      await makeCwvRun({
        projectId: project.id,
        pageId: poor.id,
        lcp: 6,
        inp: 700,
        cls: 0.4,
      });

      const snapshot = await buildOnpageDailySnapshot(project.id, DATE);

      expect(snapshot.cwvTotal).toBe(2);
      expect(snapshot.cwvGood).toBe(1);
    });
  });

  it("re-running a day corrects the row rather than duplicating it", async () => {
    await withCleanDb(async () => {
      const project = await seedProject("idempotent");

      await makePage({
        projectId: project.id,
        cuid: "page-first",
        url: "https://rollup.example.com/first",
        firstSeenDate: "2026-01-01",
        statusCode: 200,
      });

      await runOnpageRollup(DATE);

      await makePage({
        projectId: project.id,
        cuid: "page-second",
        url: "https://rollup.example.com/second",
        firstSeenDate: "2026-01-01",
        statusCode: 404,
      });

      await runOnpageRollup(DATE);

      const rows = await onpageDailyRepo.listByDateRange(
        project.id,
        DATE,
        DATE,
      );

      expect(rows).toHaveLength(1);
      expect(rows[0]!.http2xx).toBe(1);
      expect(rows[0]!.http4xx).toBe(1);
    });
  });
});
