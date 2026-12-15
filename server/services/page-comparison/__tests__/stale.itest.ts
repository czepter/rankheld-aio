import { beforeEach, expect, it, vi } from "vitest";

import * as pageRepo from "#server/repositories/page-comparison-page.repo";
import * as comparisonRepo from "#server/repositories/page-comparison.repo";
import { makePageComparison } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { seedKeyword } from "#server/test/page-comparison-seed";

const alive = vi.hoisted(() => new Set<string>());

vi.mock("#server/workers/queues", () => ({
  queues: {
    pageComparison: {
      add: vi.fn(async () => undefined),
      getJob: vi.fn(async (id: string) =>
        alive.has(id) ? { getState: async () => "active" } : null,
      ),
    },
  },
}));

const { failStaleComparisons } = await import("../stale");
const { ENQUEUE_GRACE_MS, STALE_RUNNING_MS } = await import("../limits");

const NOW = new Date("2026-07-15T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const jobOf = (id: number) => `page-comparison-${id}`;

async function running(
  keyword: string,
  createdAt: Date,
  status: "queued" | "fetching" = "fetching",
) {
  const { project, tracked } = await seedKeyword({ keyword });
  return makePageComparison({
    projectId: project.id,
    trackedKeywordId: tracked.id,
    createdAt,
    pages: [
      { slot: 0, status },
      { slot: 1, status: "queued" },
    ],
  });
}

const statusOf = async (id: number) =>
  (await comparisonRepo.findById(id))?.status;

describeIntegration("failStaleComparisons", () => {
  beforeEach(() => alive.clear());

  it("fails a running comparison without a job, and its pages", () =>
    withCleanDb(async () => {
      const orphan = await running("a", ago(ENQUEUE_GRACE_MS * 5));

      const result = await failStaleComparisons(NOW);

      expect(result).toEqual({ withoutJob: 1, tooOld: 0 });
      expect(await statusOf(orphan.id)).toBe("failed");
      const pages = await pageRepo.listByComparison(orphan.id);
      expect(pages.map((p) => [p.status, p.statusReason])).toEqual([
        ["failed", "internal"],
        ["failed", "internal"],
      ]);
    }));

  it("keeps a comparison whose job is alive", () =>
    withCleanDb(async () => {
      const live = await running("b", ago(ENQUEUE_GRACE_MS * 5));
      alive.add(jobOf(live.id));

      expect(await failStaleComparisons(NOW)).toEqual({
        withoutJob: 0,
        tooOld: 0,
      });
      expect(await statusOf(live.id)).toBe("running");
    }));

  it("keeps a comparison that is a moment old and has no job yet", () =>
    withCleanDb(async () => {
      const fresh = await running("c", ago(2_000));

      expect(await failStaleComparisons(NOW)).toEqual({
        withoutJob: 0,
        tooOld: 0,
      });
      expect(await statusOf(fresh.id)).toBe("running");
    }));

  it("fails one older than the time bound even with a job, pages included", () =>
    withCleanDb(async () => {
      const old = await running("d", ago(STALE_RUNNING_MS + 60_000));
      alive.add(jobOf(old.id));

      expect(await failStaleComparisons(NOW)).toEqual({
        withoutJob: 0,
        tooOld: 1,
      });
      expect(await statusOf(old.id)).toBe("failed");
      const pages = await pageRepo.listByComparison(old.id);
      expect(pages.every((p) => p.status === "failed")).toBe(true);
      expect((await comparisonRepo.findById(old.id))?.finishedAt).toEqual(NOW);
    }));
});
