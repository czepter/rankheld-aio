import { afterEach, beforeEach, expect, it, vi } from "vitest";

import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as sitemapEventRepo from "#server/repositories/sitemap-event.repo";
import {
  FIXED_NOW,
  makeCwvRun,
  makePage,
  makePageStateEvent,
  makeProject,
  makeSitemapFetchEvent,
  makeSitemapUrlMembershipEvent,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

beforeEach(() => {
  vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(FIXED_NOW.getTime() - days * DAY);

/**
 * The event timeline reads three hypertables through a window function. These
 * tests pin the three things that go wrong quietly: the lower bound (nothing
 * older than `since` is read, so the first row inside it has no predecessor),
 * the predecessor itself (per page, per device) and "only changes come back".
 */
describeIntegration("onpage events repositories", () => {
  it("listStatusTransitions returns only changes, each with its predecessor", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      const other = await makePage({
        projectId: project.id,
        url: "https://example.com/b",
      });
      const seed = (pageId: number, days: number, statusCode: number | null) =>
        makePageStateEvent({
          pageId,
          projectId: project.id,
          capturedAt: daysAgo(days),
          statusCode,
          errorMessage: statusCode === null ? "timeout" : null,
        });

      await seed(page.id, 5, 200);
      await seed(page.id, 4, 200); // unchanged
      await seed(page.id, 3, 404); // 200 -> 404
      await seed(page.id, 2, null); // 404 -> error
      await seed(page.id, 1, 200); // error -> 200
      await seed(other.id, 3, 200); // first check of another page: no change
      await seed(other.id, 2, 200);

      const rows = await pageRepo.listStatusTransitions(
        project.id,
        daysAgo(10),
      );

      expect(
        rows.map((row) => [row.pageId, row.prevStatusCode, row.statusCode]),
      ).toEqual([
        [page.id, 200, 404],
        [page.id, 404, null],
        [page.id, null, 200],
      ]);
      expect(rows[0]!.capturedMs).toBe(daysAgo(3).getTime());
      expect(rows[0]!.prevCapturedMs).toBe(daysAgo(4).getTime());
      expect(rows[1]!.errorMessage).toBe("timeout");
      expect(rows[2]!.prevErrorMessage).toBe("timeout");
    });
  });

  it("listStatusTransitions reads nothing before the bound, so the first row in it has no predecessor", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      const seed = (days: number, statusCode: number) =>
        makePageStateEvent({
          pageId: page.id,
          projectId: project.id,
          capturedAt: daysAgo(days),
          statusCode,
        });

      await seed(9, 200); // before the bound
      await seed(6, 500); // first inside the bound: nothing to differ from
      await seed(3, 200);

      const rows = await pageRepo.listStatusTransitions(project.id, daysAgo(7));
      expect(rows.map((row) => [row.prevStatusCode, row.statusCode])).toEqual([
        [500, 200],
      ]);

      const wider = await pageRepo.listStatusTransitions(
        project.id,
        daysAgo(10),
      );
      expect(wider.map((row) => [row.prevStatusCode, row.statusCode])).toEqual([
        [200, 500],
        [500, 200],
      ]);
    });
  });

  it("listStatusTransitions leaves other projects out", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const foreign = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: foreign.id,
        url: "https://example.com/a",
      });
      await makePageStateEvent({
        pageId: page.id,
        projectId: foreign.id,
        capturedAt: daysAgo(3),
        statusCode: 200,
      });
      await makePageStateEvent({
        pageId: page.id,
        projectId: foreign.id,
        capturedAt: daysAgo(2),
        statusCode: 404,
      });

      expect(
        await pageRepo.listStatusTransitions(project.id, daysAgo(10)),
      ).toEqual([]);
    });
  });

  it("listSignalTransitions skips failed checks, so a failure is not a signal change", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      const seed = (
        days: number,
        extra: Parameters<typeof makePageStateEvent>[0] extends infer T
          ? Partial<T>
          : never,
      ) =>
        makePageStateEvent({
          pageId: page.id,
          projectId: project.id,
          capturedAt: daysAgo(days),
          statusCode: 200,
          ...extra,
        });

      await seed(5, { metaRobots: "index, follow" });
      await seed(4, {
        statusCode: null,
        errorMessage: "timeout",
        metaRobots: null,
      });
      await seed(3, { metaRobots: "index, follow" }); // same as day 5
      await seed(2, { metaRobots: "noindex, follow", robotsBlocked: false });
      await seed(1, {
        metaRobots: "noindex, follow",
        robotsBlocked: false,
        xRobotsTag: "noindex",
      });

      const rows = await pageRepo.listSignalTransitions(
        project.id,
        daysAgo(10),
      );

      expect(
        rows.map((row) => [row.prevMetaRobots, row.metaRobots, row.xRobotsTag]),
      ).toEqual([
        ["index, follow", "noindex, follow", null],
        ["noindex, follow", "noindex, follow", "noindex"],
      ]);
    });
  });

  it("listSignalTransitions returns the title and its predecessor, and not unchanged ones", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      const seed = (days: number, title: string | null) =>
        makePageStateEvent({
          pageId: page.id,
          projectId: project.id,
          capturedAt: daysAgo(days),
          statusCode: 200,
          title,
        });

      await seed(5, "Alt");
      await seed(4, "Alt");
      await seed(3, "Neu");
      await seed(2, null); // an unread check is not a title change

      const rows = await pageRepo.listSignalTransitions(
        project.id,
        daysAgo(10),
      );
      expect(rows.map((row) => [row.prevTitle, row.title])).toEqual([
        ["Alt", "Neu"],
        ["Neu", null],
      ]);
    });
  });

  it("listVitalsTransitions compares per page and device and skips failed runs", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      const run = (
        days: number,
        device: string,
        lcp: number | null,
        errorMessage: string | null = null,
      ) =>
        makeCwvRun({
          pageId: page.id,
          projectId: project.id,
          capturedAt: daysAgo(days),
          device,
          lcp,
          errorMessage,
        });

      await run(40, "mobile", 2.1);
      await run(38, "desktop", 1.0);
      await run(20, "mobile", null, "lighthouse failed");
      await run(5, "mobile", 4.3);
      await run(4, "desktop", 1.1);

      const rows = await cwvRunRepo.listVitalsTransitions(
        project.id,
        daysAgo(60),
      );

      expect(rows.map((row) => [row.device, row.prevLcp, row.lcp])).toEqual([
        ["mobile", 2.1, 4.3],
        ["desktop", 1.0, 1.1],
      ]);

      const bounded = await cwvRunRepo.listVitalsTransitions(
        project.id,
        daysAgo(6),
      );
      expect(bounded).toEqual([]);
    });
  });

  it("listFetchEventsSince is bounded and ordered oldest first", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const seed = (days: number) =>
        makeSitemapFetchEvent({
          projectId: project.id,
          sitemapId: "https://example.com/sitemap.xml",
          capturedAt: daysAgo(days),
        });
      await seed(2);
      await seed(9);
      await seed(5);

      const rows = await sitemapEventRepo.listFetchEventsSince(
        project.id,
        daysAgo(7),
      );
      expect(rows.map((row) => row.capturedMs)).toEqual([
        daysAgo(5).getTime(),
        daysAgo(2).getTime(),
      ]);
    });
  });

  it("listMembershipChangesForCrawl returns what this crawl added and removed, not what it merely saw again", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const sitemapId = "https://example.com/sitemap.xml";
      const previous = daysAgo(3);
      const current = daysAgo(1);
      const seed = (
        pageUrl: string,
        capturedAt: Date,
        event: "added" | "removed",
      ) =>
        makeSitemapUrlMembershipEvent({
          projectId: project.id,
          sitemapId,
          pageUrl,
          capturedAt,
          event,
        });

      await seed("/old", previous, "added");
      await seed("/kept", previous, "added");
      await seed("/kept", current, "added"); // seen again
      await seed("/new-b", current, "added");
      await seed("/new-a", current, "added");
      await seed("/old", new Date(current.getTime() + 2_000), "removed");

      const window = (at: Date) => ({
        fromMs: at.getTime(),
        toMs: at.getTime() + 15 * 60_000,
      });
      const changes = await sitemapEventRepo.listMembershipChangesForCrawl(
        project.id,
        sitemapId,
        window(current),
        window(previous),
        10,
      );

      expect(changes).toEqual({
        added: ["/new-a", "/new-b"],
        removed: ["/old"],
      });

      const limited = await sitemapEventRepo.listMembershipChangesForCrawl(
        project.id,
        sitemapId,
        window(current),
        window(previous),
        1,
      );
      expect(limited.added).toEqual(["/new-a"]);
    });
  });

  it("listIdentitiesByProjectId returns the project's pages only", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const foreign = await makeProject({ userId: user.id });
      await makePage({
        projectId: project.id,
        url: "https://example.com/a",
        cuid: "page-a",
        firstSeenDate: "2026-07-01",
      });
      await makePage({ projectId: foreign.id, url: "https://other.com/" });

      const rows = await pageRepo.listIdentitiesByProjectId(project.id);
      expect(rows.map((row) => [row.cuid, row.firstSeenDate])).toEqual([
        ["page-a", "2026-07-01"],
      ]);
    });
  });
});
