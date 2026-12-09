import { afterEach, beforeEach, expect, it, vi } from "vitest";

import * as auditFindingRepo from "#server/repositories/audit-finding.repo";
import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as sitemapEventRepo from "#server/repositories/sitemap-event.repo";
import {
  FIXED_NOW,
  makeAuditRunWithFindings,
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

  it("listSignalTransitions returns the content columns and only the changes that matter", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      const read = {
        extractionVersion: 1,
        contentHash: "h1",
        mainWordCount: 500,
        contentInternalLinkCount: 12,
        frameHash: "f1",
        frameInternalLinkCount: 30,
        metaDescription: "Beschreibung",
        h1Texts: ["Titel"],
        imagesMissingAlt: 1,
      };
      const seed = (
        days: number,
        extra: Parameters<typeof makePageStateEvent>[0],
      ) =>
        makePageStateEvent({
          pageId: page.id,
          projectId: project.id,
          capturedAt: daysAgo(days),
          statusCode: 200,
          wordCount: 900,
          ...read,
          ...extra,
        });

      await seed(6, {} as never);
      await seed(5, {} as never); // nothing differs: not returned
      await seed(4, { frameHash: "f2" } as never);
      await seed(3, { contentHash: "h2", mainWordCount: 480 } as never);
      await seed(2, { mainWordCount: 200, contentHash: "h2" } as never);
      await seed(1, {
        h1Texts: ["Neu", "Zwei"],
        metaDescription: "",
        imagesMissingAlt: 5,
        contentInternalLinkCount: 4,
        contentHash: "h2",
        mainWordCount: 200,
      } as never);

      const rows = await pageRepo.listSignalTransitions(
        project.id,
        daysAgo(10),
      );

      // The frame changes on day 4 and back on day 3; day 2 and 1 are
      // returned for the words and the links.
      expect(rows.map((row) => row.content.frameHash)).toEqual([
        "f2",
        "f1",
        "f1",
        "f1",
      ]);
      expect(rows.map((row) => row.capturedMs)).toEqual([
        daysAgo(4).getTime(),
        daysAgo(3).getTime(),
        daysAgo(2).getTime(),
        daysAgo(1).getTime(),
      ]);
      const last = rows.at(-1)!;
      expect(last.content).toEqual({
        title: null,
        metaDescription: "",
        h1Texts: ["Neu", "Zwei"],
        imagesMissingAlt: 5,
        wordCount: 900,
        contentHash: "h2",
        mainWordCount: 200,
        contentInternalLinkCount: 4,
        frameHash: "f1",
        frameInternalLinkCount: 30,
        extractionVersion: 1,
      });
      expect(last.prevContent).toMatchObject({
        metaDescription: "Beschreibung",
        h1Texts: ["Titel"],
        mainWordCount: 200,
        contentInternalLinkCount: 12,
      });
    });
  });

  it("listSignalTransitions leaves unread checks and equal rows out", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      for (const [days, hash] of [
        [3, null],
        [2, "h1"],
        [1, "h1"],
      ] as const) {
        await makePageStateEvent({
          pageId: page.id,
          projectId: project.id,
          capturedAt: daysAgo(days),
          statusCode: 200,
          contentHash: hash,
          extractionVersion: hash ? 1 : null,
        });
      }
      // null -> "h1" (the first check after the migration) is not a change.
      expect(
        await pageRepo.listSignalTransitions(project.id, daysAgo(10)),
      ).toEqual([]);
    });
  });

  it("listSignalTransitions returns a chain of two redirects after one", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      for (const [days, redirectCount] of [
        [3, 1],
        [2, 2],
        [1, 2],
      ] as const) {
        await makePageStateEvent({
          pageId: page.id,
          projectId: project.id,
          capturedAt: daysAgo(days),
          statusCode: 200,
          redirectCount,
        });
      }
      const rows = await pageRepo.listSignalTransitions(
        project.id,
        daysAgo(10),
      );
      expect(
        rows.map((row) => [row.prevRedirectCount, row.redirectCount]),
      ).toEqual([[1, 2]]);
    });
  });

  it("listStatusTransitions returns the first check of a redirect loop", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      await makePageStateEvent({
        pageId: page.id,
        projectId: project.id,
        capturedAt: daysAgo(3),
        statusCode: 301,
      });
      await makePageStateEvent({
        pageId: page.id,
        projectId: project.id,
        capturedAt: daysAgo(2),
        statusCode: 301,
        errorMessage: "Redirect loop at https://example.com/a",
      });
      await makePageStateEvent({
        pageId: page.id,
        projectId: project.id,
        capturedAt: daysAgo(1),
        statusCode: 301,
        errorMessage: "Redirect loop at https://example.com/a",
      });
      const rows = await pageRepo.listStatusTransitions(
        project.id,
        daysAgo(10),
      );
      // The second loop check repeats the first and is not a transition.
      expect(rows.map((row) => row.capturedMs)).toEqual([daysAgo(2).getTime()]);
    });
  });

  it("listResponseTimeShifts gives one row per slow stretch, in both directions", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      const steady = await makePage({
        projectId: project.id,
        url: "https://example.com/steady",
      });
      // 400 ms x 3, then 2500 ms x 5, then 300 ms x 5.
      const series = [
        ...Array(3).fill(400),
        ...Array(5).fill(2500),
        ...Array(5).fill(300),
      ] as number[];
      for (const [index, ms] of series.entries()) {
        await makePageStateEvent({
          pageId: page.id,
          projectId: project.id,
          capturedAt: new Date(daysAgo(14).getTime() + index * 3_600_000 * 6),
          statusCode: 200,
          responseTimeMs: ms,
        });
        await makePageStateEvent({
          pageId: steady.id,
          projectId: project.id,
          capturedAt: new Date(daysAgo(14).getTime() + index * 3_600_000 * 6),
          statusCode: 200,
          responseTimeMs: 1500 + (index % 2) * 100, // slow, but not slower
        });
      }

      const rows = await pageRepo.listResponseTimeShifts(
        project.id,
        daysAgo(20),
      );
      expect(
        rows.map((row) => [
          row.pageId,
          row.direction,
          row.beforeMs,
          row.recentMs,
        ]),
      ).toEqual([
        [page.id, "slower", 400, 2500],
        [page.id, "faster", 2500, 300],
      ]);
      // The first slower check is the third slow one: the median of the last
      // three has just moved.
      expect(rows[0]!.capturedMs).toBe(
        daysAgo(14).getTime() + 5 * 3_600_000 * 6,
      );
    });
  });

  it("listResponseTimeShifts needs six checks with a response time", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      for (const [index, ms] of [100, 100, 100, 5000, 5000].entries()) {
        await makePageStateEvent({
          pageId: page.id,
          projectId: project.id,
          capturedAt: daysAgo(10 - index),
          statusCode: 200,
          responseTimeMs: ms,
        });
      }
      expect(
        await pageRepo.listResponseTimeShifts(project.id, daysAgo(20)),
      ).toEqual([]);
    });
  });

  it("listCheckCounts counts the pages checked per hour with content read", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const a = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      const b = await makePage({
        projectId: project.id,
        url: "https://example.com/b",
      });
      const hour = new Date("2026-07-14T10:20:00Z");
      for (const [pageId, minutes, hash] of [
        [a.id, 0, "x"],
        [a.id, 10, "y"], // the same page twice in an hour counts once
        [b.id, 5, null], // read without content: not counted
      ] as const) {
        await makePageStateEvent({
          pageId,
          projectId: project.id,
          capturedAt: new Date(hour.getTime() + minutes * 60_000),
          statusCode: 200,
          contentHash: hash,
          extractionVersion: 1,
        });
      }
      const rows = await pageRepo.listCheckCounts(project.id, daysAgo(10));
      expect(rows).toEqual([
        {
          hourMs: Date.parse("2026-07-14T10:00:00Z"),
          contentPages: 1,
          framePages: 0,
        },
      ]);
    });
  });

  it("listVitalsTransitions carries the Lighthouse scores", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      await makeCwvRun({
        pageId: page.id,
        projectId: project.id,
        capturedAt: daysAgo(3),
        performanceScore: 90,
        seoScore: 95,
      });
      await makeCwvRun({
        pageId: page.id,
        projectId: project.id,
        capturedAt: daysAgo(2),
        performanceScore: 70,
        seoScore: 95,
      });
      const [row] = await cwvRunRepo.listVitalsTransitions(
        project.id,
        daysAgo(10),
      );
      expect(row).toMatchObject({
        prevPerformanceScore: 90,
        performanceScore: 70,
        prevSeoScore: 95,
        seoScore: 95,
      });
    });
  });

  it("listFailedRuns marks whether the run before a failure worked, per device", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const page = await makePage({
        projectId: project.id,
        url: "https://example.com/a",
      });
      const run = (days: number, device: string, errorMessage: string | null) =>
        makeCwvRun({
          pageId: page.id,
          projectId: project.id,
          capturedAt: daysAgo(days),
          device,
          lcp: errorMessage ? null : 2,
          errorMessage,
        });
      await run(6, "mobile", "first and nothing before"); // no predecessor
      await run(5, "mobile", null);
      await run(4, "mobile", "timeout"); // after a success
      await run(3, "mobile", "timeout"); // after a failure
      await run(5, "desktop", null);
      await run(2, "desktop", "boom");

      const rows = await cwvRunRepo.listFailedRuns(project.id, daysAgo(10));
      expect(
        rows.map((row) => [row.device, row.capturedMs, row.previousWorked]),
      ).toEqual(
        [
          ["mobile", daysAgo(4).getTime(), true],
          ["mobile", daysAgo(3).getTime(), false],
          ["desktop", daysAgo(2).getTime(), true],
        ].sort((a, b) => (a[1] as number) - (b[1] as number)),
      );
    });
  });

  it("listUrlsStillInSitemaps looks at the newest membership event per sitemap", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const event = (
        sitemapId: string,
        pageUrl: string,
        days: number,
        kind: "added" | "removed",
      ) =>
        makeSitemapUrlMembershipEvent({
          projectId: project.id,
          sitemapId,
          pageUrl,
          capturedAt: daysAgo(days),
          event: kind,
        });
      await event("s1", "/gone", 5, "added");
      await event("s1", "/gone", 2, "removed");
      await event("s1", "/moved", 5, "added");
      await event("s1", "/moved", 2, "removed");
      await event("s2", "/moved", 2, "added");
      await event("s1", "/kept", 1, "added");

      const listed = await sitemapEventRepo.listUrlsStillInSitemaps(
        project.id,
        ["/gone", "/moved", "/kept", "/never"],
        daysAgo(10),
      );
      expect([...listed].sort()).toEqual(["/kept", "/moved"]);
      expect(
        await sitemapEventRepo.listUrlsStillInSitemaps(
          project.id,
          [],
          daysAgo(10),
        ),
      ).toEqual(new Set());
    });
  });

  it("listNewFindingCounts counts the new findings of finished runs by severity", async () => {
    await withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeAuditRunWithFindings({
        projectId: project.id,
        cuid: "run-first",
        finishedAt: daysAgo(9),
        // The first run has nothing to be new against.
        findings: [
          { checkId: "a", url: "/1", severity: "warning", isNew: null },
        ],
      });
      await makeAuditRunWithFindings({
        projectId: project.id,
        cuid: "run-second",
        finishedAt: daysAgo(3),
        findings: [
          { checkId: "a", url: "/1", severity: "warning", isNew: false },
          { checkId: "b", url: "/2", severity: "critical", isNew: true },
          { checkId: "c", url: "/2", severity: "info", isNew: true },
          { checkId: "c", url: "/3", severity: "info", isNew: true },
        ],
      });
      await makeAuditRunWithFindings({
        projectId: project.id,
        cuid: "run-failed",
        status: "failed",
        finishedAt: daysAgo(2),
        findings: [
          { checkId: "z", url: "/9", severity: "critical", isNew: true },
        ],
      });

      const rows = await auditFindingRepo.listNewFindingCounts(
        project.id,
        daysAgo(5),
      );
      expect(rows).toEqual([
        {
          runCuid: "run-second",
          finishedMs: daysAgo(3).getTime(),
          critical: 1,
          warning: 0,
          info: 2,
        },
      ]);
      // An older bound brings the first run in, but it has no new findings.
      expect(
        (
          await auditFindingRepo.listNewFindingCounts(project.id, daysAgo(20))
        ).map((row) => row.runCuid),
      ).toEqual(["run-second"]);
    });
  });
});
