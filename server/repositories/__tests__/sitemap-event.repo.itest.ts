import { afterEach, beforeEach, expect, it, vi } from "vitest";

import * as repo from "#server/repositories/sitemap-event.repo";
import {
  makeProject,
  makeSitemapFetchEvent,
  makeSitemapUrlMembershipEvent,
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

/**
 * `sitemap_fetch_events` and `sitemap_url_membership_events` are hypertables
 * chunked on `captured_at` in 7-day partitions. Both repository methods used
 * to read with no date predicate at all -- an Append-scan across every
 * chunk a project ever had, just to reduce to the latest state in JS. Both
 * now carry a 90-day lower bound (matching this codebase's convention); the
 * both-edges tests below prove the bound lands exactly where intended.
 */

function daysAgo(days: number): Date {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return date;
}

describeIntegration("sitemap-event.repo", () => {
  it("findFetchEventsByProjectId excludes a row just outside the 90-day window and includes one just inside, at both edges", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await makeSitemapFetchEvent({
        projectId: project.id,
        sitemapId: "sitemap-in",
        capturedAt: daysAgo(90), // just inside (>= is inclusive)
      });
      await makeSitemapFetchEvent({
        projectId: project.id,
        sitemapId: "sitemap-out",
        capturedAt: daysAgo(91), // just outside
      });

      const rows = await repo.findFetchEventsByProjectId(project.id);

      expect(rows.map((r) => r.sitemapId)).toEqual(["sitemap-in"]);
    });
  });

  it("findFetchEventsByProjectId excludes another project's rows", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const projectA = await makeProject({ userId: user.id, cuid: "proj-a" });
      const projectB = await makeProject({ userId: user.id, cuid: "proj-b" });

      await makeSitemapFetchEvent({ projectId: projectA.id, sitemapId: "a" });
      await makeSitemapFetchEvent({ projectId: projectB.id, sitemapId: "b" });

      const rows = await repo.findFetchEventsByProjectId(projectA.id);

      expect(rows.map((r) => r.sitemapId)).toEqual(["a"]);
    });
  });

  it("findMembershipEventsByProjectAndSitemapIds excludes a row just outside the 90-day window and includes one just inside, at both edges", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "sm-1",
        pageUrl: "https://example.com/in",
        capturedAt: daysAgo(90),
      });
      await makeSitemapUrlMembershipEvent({
        projectId: project.id,
        sitemapId: "sm-1",
        pageUrl: "https://example.com/out",
        capturedAt: daysAgo(91),
      });

      const rows = await repo.findMembershipEventsByProjectAndSitemapIds(
        project.id,
        ["sm-1"],
      );

      expect(rows.map((r) => r.pageUrl)).toEqual(["https://example.com/in"]);
    });
  });

  it("findMembershipEventsByProjectAndSitemapIds returns [] without querying when sitemapIds is empty", async () => {
    await withCleanDb(async () => {
      const rows = await repo.findMembershipEventsByProjectAndSitemapIds(1, []);
      expect(rows).toEqual([]);
    });
  });

  it("insertFetchEvent writes a row readable back via findFetchEventsByProjectId", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await repo.insertFetchEvent({
        projectId: project.id,
        sitemapId: "https://example.com/sitemap.xml",
        fetchStatus: "ok",
        urlCount: 5,
        newUrls: 2,
        removedUrls: 1,
      });

      const rows = await repo.findFetchEventsByProjectId(project.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toEqual(
        expect.objectContaining({
          sitemapId: "https://example.com/sitemap.xml",
          fetchStatus: "ok",
          urlCount: 5,
          newUrls: 2,
          removedUrls: 1,
        }),
      );
    });
  });

  it("insertMembershipEvents writes rows readable back via findMembershipEventsByProjectAndSitemapIds", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });

      await repo.insertMembershipEvents([
        {
          projectId: project.id,
          sitemapId: "sm-1",
          pageUrl: "https://example.com/a",
          event: "added",
        },
        {
          projectId: project.id,
          sitemapId: "sm-1",
          pageUrl: "https://example.com/b",
          event: "removed",
        },
      ]);

      const rows = await repo.findMembershipEventsByProjectAndSitemapIds(
        project.id,
        ["sm-1"],
      );
      const byUrl = Object.fromEntries(rows.map((r) => [r.pageUrl, r.event]));
      expect(byUrl).toEqual({
        "https://example.com/a": "added",
        "https://example.com/b": "removed",
      });
    });
  });

  it("insertMembershipEvents is a no-op on an empty array", async () => {
    await withCleanDb(async () => {
      await expect(repo.insertMembershipEvents([])).resolves.toBeUndefined();
    });
  });
});
