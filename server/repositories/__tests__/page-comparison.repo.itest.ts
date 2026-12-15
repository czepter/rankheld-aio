import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

import { db } from "#server/db";
import {
  pageComparisonPages,
  pageComparisons,
  trackedKeywords,
} from "#server/db/schema.postgres";
import * as backlinkRepo from "#server/repositories/page-comparison-backlink.repo";
import * as pageRepo from "#server/repositories/page-comparison-page.repo";
import * as repo from "#server/repositories/page-comparison.repo";
import {
  FIXED_NOW,
  makePageComparison,
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

async function seed(keywords = ["hochzeitsfotograf jena"]) {
  const user = await makeUser();
  const project = await makeProject({ userId: user.id });
  const tracked = [];
  for (const keyword of keywords) {
    const unit = await makeSerpKeyword({ keyword, normalizedKeyword: keyword });
    tracked.push(
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword,
        normalizedKeyword: keyword,
      }),
    );
  }
  return { project, tracked };
}

const page = (slot: 0 | 1 | 2) => ({
  slot,
  role: slot === 0 ? ("own" as const) : ("rival" as const),
  url: `https://seite-${slot}.example/`,
  domain: `seite-${slot}.example`,
  rank: slot === 0 ? 4 : slot,
  serp: null,
  extractionVersion: 1,
  scoreVersion: 1,
});

const input = (
  projectId: number,
  trackedKeywordId: number,
  slots: (0 | 1 | 2)[] = [0, 1, 2],
): repo.CreateComparisonInput => ({
  projectId,
  trackedKeywordId,
  keyword: "hochzeitsfotograf jena",
  device: "desktop",
  locationCode: 2276,
  languageCode: "de",
  serpDate: "2026-07-14",
  serpContext: null,
  pages: slots.map(page),
});

describeIntegration("page-comparison.repo", () => {
  it("createWithPages writes the comparison and its three pages", async () => {
    await withCleanDb(async () => {
      const { project, tracked } = await seed();
      const row = await repo.createWithPages(input(project.id, tracked[0]!.id));
      expect(row.status).toBe("running");
      const pages = await pageRepo.listByComparison(row.id);
      expect(pages.map((p) => [p.slot, p.role, p.status])).toEqual([
        [0, "own", "queued"],
        [1, "rival", "queued"],
        [2, "rival", "queued"],
      ]);
      expect(pages.every((p) => p.projectId === project.id)).toBe(true);
    });
  });

  it("refuses a second running comparison for the same keyword", async () => {
    await withCleanDb(async () => {
      const { project, tracked } = await seed();
      const first = await repo.createWithPages(
        input(project.id, tracked[0]!.id),
      );
      const second = repo.createWithPages(input(project.id, tracked[0]!.id));
      await expect(second).rejects.toThrow(
        /page_comparisons_one_running|duplicate|Failed query/,
      );
      const running = await repo.findRunningByTrackedKeyword(
        project.id,
        tracked[0]!.id,
      );
      expect(running?.cuid).toBe(first.cuid);
      expect(await db.select().from(pageComparisons)).toHaveLength(1);
    });
  });

  it("a finished comparison does not block a new one, and keywords are independent", async () => {
    await withCleanDb(async () => {
      const { project, tracked } = await seed(["a keyword", "b keyword"]);
      const first = await repo.createWithPages(
        input(project.id, tracked[0]!.id),
      );
      await repo.finish(first.id, "done", FIXED_NOW);
      const [again, other] = await Promise.all([
        repo.createWithPages(input(project.id, tracked[0]!.id)),
        repo.createWithPages(input(project.id, tracked[1]!.id)),
      ]);
      expect(again.status).toBe("running");
      expect(other.status).toBe("running");
      expect(await repo.countRunning()).toBe(2);
    });
  });

  it("rejects a rival in slot 0 and an own page in slot 1", async () => {
    await withCleanDb(async () => {
      const { project, tracked } = await seed();
      const comparison = await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked[0]!.id,
        pages: [],
      });
      const insert = (slot: 0 | 1, role: "own" | "rival") =>
        db.insert(pageComparisonPages).values({
          comparisonId: comparison.id,
          projectId: project.id,
          slot,
          role,
          url: "https://x.example/",
          domain: "x.example",
          extractionVersion: 1,
          scoreVersion: 1,
        });
      await expect(insert(0, "rival")).rejects.toThrow();
      await expect(insert(1, "own")).rejects.toThrow();
      await expect(insert(0, "own")).resolves.toBeDefined();
    });
  });

  it("failStaleRunning and failStaleRunningAll use started_at, else created_at", async () => {
    await withCleanDb(async () => {
      const { project, tracked } = await seed(["a keyword", "b keyword"]);
      const hoursAgo = (h: number) =>
        new Date(FIXED_NOW.getTime() - h * 3_600_000);
      const stale = await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked[0]!.id,
        status: "running",
        createdAt: hoursAgo(5),
        startedAt: hoursAgo(5),
        pages: [],
      });
      const freshStart = await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked[1]!.id,
        status: "running",
        createdAt: hoursAgo(5),
        startedAt: hoursAgo(1),
        pages: [],
      });
      const bound = hoursAgo(2);
      expect(
        await repo.failStaleRunning(tracked[1]!.id, bound, FIXED_NOW),
      ).toEqual([]);
      expect(await repo.failStaleRunningAll(bound, FIXED_NOW)).toEqual([
        stale.id,
      ]);
      expect((await repo.findById(stale.id))?.status).toBe("failed");
      expect((await repo.findById(freshStart.id))?.status).toBe("running");
      expect(
        await repo.failStaleRunning(tracked[1]!.id, FIXED_NOW, FIXED_NOW),
      ).toEqual([freshStart.id]);
      expect((await repo.findById(stale.id))?.finishedAt).toEqual(FIXED_NOW);
    });
  });

  it("failRunningByIds touches running rows only", async () => {
    await withCleanDb(async () => {
      const { project, tracked } = await seed(["a keyword", "b keyword"]);
      const running = await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked[0]!.id,
        status: "running",
        pages: [],
      });
      const done = await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked[1]!.id,
        status: "done",
        pages: [],
      });
      expect(await repo.failRunningByIds([], FIXED_NOW)).toBe(0);
      expect(
        await repo.failRunningByIds([running.id, done.id], FIXED_NOW),
      ).toBe(1);
      expect((await repo.findById(done.id))?.status).toBe("done");
      expect((await repo.listRunning()).map((r) => r.id)).toEqual([]);
    });
  });

  it("countCreatedSince respects the project and the boundary", async () => {
    await withCleanDb(async () => {
      const { project, tracked } = await seed();
      const other = await seed(["anderes keyword"]);
      const boundary = new Date("2026-07-15T00:00:00.000Z");
      const make = (projectId: number, trackedKeywordId: number, at: Date) =>
        makePageComparison({
          projectId,
          trackedKeywordId,
          status: "done",
          createdAt: at,
          pages: [],
        });
      await make(project.id, tracked[0]!.id, new Date(boundary.getTime() - 1));
      await make(project.id, tracked[0]!.id, boundary);
      await make(project.id, tracked[0]!.id, FIXED_NOW);
      await make(other.project.id, other.tracked[0]!.id, FIXED_NOW);
      expect(await repo.countCreatedSince(project.id, boundary)).toBe(2);
      expect(await repo.countCreatedSince(other.project.id, boundary)).toBe(1);
    });
  });

  it("listByTrackedKeyword pages newest first with a cursor", async () => {
    await withCleanDb(async () => {
      const { project, tracked } = await seed(["a keyword", "b keyword"]);
      const made = [];
      for (let day = 1; day <= 3; day++) {
        made.push(
          await makePageComparison({
            projectId: project.id,
            trackedKeywordId: tracked[0]!.id,
            status: "done",
            createdAt: new Date(`2026-07-0${day}T10:00:00.000Z`),
            pages: [],
          }),
        );
      }
      await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked[1]!.id,
        status: "done",
        pages: [],
      });
      const firstPage = await repo.listByTrackedKeyword(
        project.id,
        tracked[0]!.id,
        { limit: 2 },
      );
      expect(firstPage.map((r) => r.id)).toEqual([made[2]!.id, made[1]!.id]);
      const rest = await repo.listByTrackedKeyword(project.id, tracked[0]!.id, {
        limit: 2,
        beforeId: made[1]!.id,
      });
      expect(rest.map((r) => r.id)).toEqual([made[0]!.id]);
    });
  });

  it("findByProjectAndCuid is scoped to the project", async () => {
    await withCleanDb(async () => {
      const { project, tracked } = await seed();
      const stranger = await seed(["anderes keyword"]);
      const made = await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked[0]!.id,
        pages: [],
      });
      expect((await repo.findByProjectAndCuid(project.id, made.cuid))?.id).toBe(
        made.id,
      );
      expect(
        await repo.findByProjectAndCuid(stranger.project.id, made.cuid),
      ).toBeUndefined();
      expect(await repo.findById(made.id + 999)).toBeNull();
    });
  });

  it("page writes: progress, result with score_total, reset and release", async () => {
    await withCleanDb(async () => {
      const { project, tracked } = await seed();
      const made = await repo.createWithPages(
        input(project.id, tracked[0]!.id),
      );
      const [own, rival1, rival2] = await pageRepo.listByComparison(made.id);

      await pageRepo.setStatus(own!.id, {
        status: "fetching",
        startedAt: FIXED_NOW,
      });
      await pageRepo.setLighthouseRunsDone(own!.id, 2);
      await pageRepo.saveResult(own!.id, {
        status: "done",
        statusReason: null,
        score: {
          version: 1,
          total: 72,
          rawPoints: 72,
          max: 100,
          complete: true,
          areas: [],
        },
        scoreVersion: 1,
        finishedAt: FIXED_NOW,
      });
      await pageRepo.setStatus(rival1!.id, { status: "lighthouse" });
      await pageRepo.setLighthouseRunsDone(rival1!.id, 1);

      await pageRepo.resetUnfinished(made.id);
      let pages = await pageRepo.listByComparison(made.id);
      expect(pages.map((p) => p.status)).toEqual(["done", "queued", "queued"]);
      expect(pages[0]!.scoreTotal).toBe(72);
      expect(pages[0]!.lighthouseRunsDone).toBe(2);
      expect(pages[1]!.lighthouseRunsDone).toBe(0);

      await pageRepo.setStatus(rival2!.id, { status: "fetching" });
      await pageRepo.failUnfinishedPages(made.id, "deadline", FIXED_NOW);
      pages = await pageRepo.listByComparison(made.id);
      expect(pages.map((p) => [p.status, p.statusReason])).toEqual([
        ["done", null],
        ["failed", "deadline"],
        ["failed", "deadline"],
      ]);
      expect(await pageRepo.listByComparisonIds([])).toEqual([]);
      expect(await pageRepo.listByComparisonIds([made.id])).toHaveLength(3);
    });
  });

  it("deleting the tracked keyword removes comparisons, pages and reads", async () => {
    await withCleanDb(async () => {
      const { project, tracked } = await seed();
      const made = await repo.createWithPages(
        input(project.id, tracked[0]!.id),
      );
      const [own] = await pageRepo.listByComparison(made.id);
      await backlinkRepo.insertRead({
        pageId: own!.id,
        projectId: project.id,
        found: true,
        backlinks: 10,
        referringDomains: 4,
        referringPages: 8,
        rank: 12,
        backlinksSpamScore: 1,
        cached: false,
        costUsd: 0.0201,
        ledgerEntryId: null,
      });
      await db
        .delete(trackedKeywords)
        .where(eq(trackedKeywords.id, tracked[0]!.id));
      expect(await db.select().from(pageComparisons)).toHaveLength(0);
      expect(await db.select().from(pageComparisonPages)).toHaveLength(0);
      expect((await backlinkRepo.latestByPageIds([own!.id])).size).toBe(0);
    });
  });

  it("backlink reads append; latestByPageIds returns the newest per page", async () => {
    await withCleanDb(async () => {
      const { project, tracked } = await seed();
      const made = await repo.createWithPages(
        input(project.id, tracked[0]!.id),
      );
      const [own, rival] = await pageRepo.listByComparison(made.id);
      const read = (pageId: number, referringDomains: number, at: Date) =>
        backlinkRepo.insertRead({
          pageId,
          projectId: project.id,
          found: true,
          backlinks: referringDomains * 3,
          referringDomains,
          referringPages: referringDomains * 2,
          rank: null,
          backlinksSpamScore: null,
          cached: false,
          costUsd: 0.02,
          ledgerEntryId: null,
          fetchedAt: at,
        });
      const first = await read(own!.id, 5, new Date("2026-07-01T10:00:00Z"));
      expect(first.costUsd).toBe(0.02);
      await read(own!.id, 9, new Date("2026-07-10T10:00:00Z"));
      await read(rival!.id, 3, new Date("2026-07-05T10:00:00Z"));

      const latest = await backlinkRepo.latestByPageIds([own!.id, rival!.id]);
      expect(latest.get(own!.id)?.referringDomains).toBe(9);
      expect(latest.get(rival!.id)?.referringDomains).toBe(3);
      const counts = await backlinkRepo.countByPageIds([own!.id, rival!.id]);
      expect(counts.get(own!.id)).toBe(2);
      expect(counts.get(rival!.id)).toBe(1);
      expect((await backlinkRepo.latestByPageIds([])).size).toBe(0);
    });
  });
});
