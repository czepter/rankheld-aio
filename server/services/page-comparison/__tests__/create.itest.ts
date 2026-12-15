import { beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { pageComparisons } from "#server/db/schema.postgres";
import * as pageRepo from "#server/repositories/page-comparison-page.repo";
import * as comparisonRepo from "#server/repositories/page-comparison.repo";
import { eq } from "drizzle-orm";
import { makePageComparison, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const queueMocks = vi.hoisted(() => ({
  add: vi.fn(async () => undefined),
  getJob: vi.fn(async () => null as null | { getState: () => Promise<string> }),
}));

vi.mock("#server/workers/queues", () => ({
  queues: {
    pageComparison: { add: queueMocks.add, getJob: queueMocks.getJob },
  },
}));

const checkUrlMock = vi.hoisted(() => vi.fn(async (url: string) => url));

vi.mock("#server/infra/outbound/url-policy", async (importActual) => ({
  ...(await importActual<typeof import("#server/infra/outbound/url-policy")>()),
  checkUrl: async (url: string) => {
    await checkUrlMock(url);
    return { url: new URL(url), address: "93.184.216.34" };
  },
}));

const { UrlValidationError } =
  await import("#server/infra/outbound/url-policy");
const { createPageComparison } = await import("../create");
const { MAX_QUEUED_COMPARISONS, PAGE_COMPARISON_DAILY_CAP } =
  await import("../limits");
const { seedKeyword, serpItem } =
  await import("#server/test/page-comparison-seed");

const NOW = new Date("2026-07-15T12:00:00.000Z");
const input = {
  ownUrl: "https://meine-seite.example/hochzeit/",
  rivalUrls: ["https://rivale-beispiel.de/a/", "https://zweite-beispiel.de/b/"],
};
const deps = { now: () => NOW };
const SECONDS_AGO = (n: number) => new Date(NOW.getTime() - n * 1000);

const seed = () =>
  seedKeyword({
    items: [
      serpItem(2, "rivale-beispiel.de", "/a/"),
      serpItem(5, "meine-seite.example", "/hochzeit/"),
    ],
    featureItems: [
      { type: "people_also_ask", question: "Was kostet ein Fotograf?" },
      { type: "ai_overview", url: "https://rivale-beispiel.de/a/" },
    ],
  });

describeIntegration("createPageComparison", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queueMocks.getJob.mockResolvedValue(null);
  });

  it("stores the pinned SERP facts and enqueues the job", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seed();

      const item = await createPageComparison(
        user.id,
        project.cuid,
        tracked.cuid,
        input,
        deps,
      );

      expect(item.status).toBe("running");
      expect(item.pages.map((p) => [p.slot, p.rank, p.status])).toEqual([
        [0, 5, "queued"],
        [1, 2, "queued"],
        [2, null, "queued"],
      ]);
      const row = await comparisonRepo.findByProjectAndCuid(
        project.id,
        item.id,
      );
      expect(row?.serpDate).toBe("2026-07-14");
      expect(row?.serpContext?.paaQuestions).toEqual([
        "Was kostet ein Fotograf?",
      ]);
      const pages = await pageRepo.listByComparison(row!.id);
      expect(pages[1]?.serp?.citedInAiOverview).toBe(true);
      expect(pages[0]?.extractionVersion).toBe(1);
      expect(queueMocks.add).toHaveBeenCalledWith(
        "run",
        { comparisonId: row!.id, projectId: project.id },
        { jobId: `page-comparison-${row!.id}` },
      );
    }));

  it.each([
    [{ ...input, ownUrl: "kein-link" }, "invalid_url"],
    [
      { ...input, ownUrl: "https://fremd-beispiel.de/" },
      "own_url_foreign_domain",
    ],
    [{ ...input, rivalUrls: [input.ownUrl] }, "duplicate_url"],
    [{ ...input, rivalUrls: [] }, "rivals_count"],
    [
      {
        ...input,
        rivalUrls: [
          "https://a-beispiel.de/",
          "https://b-beispiel.de/",
          "https://c-beispiel.de/",
        ],
      },
      "rivals_count",
    ],
  ])("refuses %j with %s", (body, code) =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seed();
      await expect(
        createPageComparison(user.id, project.cuid, tracked.cuid, body, deps),
      ).rejects.toMatchObject({ statusCode: 400, data: { code } });
      expect(queueMocks.add).not.toHaveBeenCalled();
    }),
  );

  it("accepts a rival on the own domain", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seed();
      const item = await createPageComparison(
        user.id,
        project.cuid,
        tracked.cuid,
        { ...input, rivalUrls: ["https://meine-seite.example/anders/"] },
        deps,
      );
      expect(item.pages).toHaveLength(2);
    }));

  it("refuses a url the policy refuses", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seed();
      checkUrlMock.mockImplementationOnce(async () => undefined as never);
      checkUrlMock.mockImplementationOnce(async () => {
        throw new UrlValidationError("private", "PRIVATE_IP_DETECTED");
      });

      await expect(
        createPageComparison(user.id, project.cuid, tracked.cuid, input, deps),
      ).rejects.toMatchObject({
        statusCode: 400,
        data: {
          code: "url_not_allowed",
          field: "rivalUrls.0",
          reason: "PRIVATE_IP_DETECTED",
        },
      });
    }));

  it("answers 409 with the running comparison while its job is alive", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seed();
      const running = await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked.id,
      });
      queueMocks.getJob.mockResolvedValue({ getState: async () => "waiting" });

      await expect(
        createPageComparison(user.id, project.cuid, tracked.cuid, input, deps),
      ).rejects.toMatchObject({
        statusCode: 409,
        data: { code: "comparison_running", comparisonId: running.cuid },
      });
    }));

  it("releases a running comparison without a live job and replaces it", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seed();
      const lost = await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked.id,
        createdAt: SECONDS_AGO(300),
      });

      const item = await createPageComparison(
        user.id,
        project.cuid,
        tracked.cuid,
        input,
        deps,
      );

      const [row] = await db
        .select()
        .from(pageComparisons)
        .where(eq(pageComparisons.id, lost.id));
      expect(row?.status).toBe("failed");
      expect(item.status).toBe("running");
      const lostPages = await pageRepo.listByComparison(lost.id);
      expect(lostPages.every((p) => p.status === "failed")).toBe(true);
    }));

  it("keeps a running comparison whose job is only about to be added", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seed();
      const fresh = await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked.id,
        createdAt: SECONDS_AGO(2),
      });

      await expect(
        createPageComparison(user.id, project.cuid, tracked.cuid, input, deps),
      ).rejects.toMatchObject({
        statusCode: 409,
        data: { code: "comparison_running", comparisonId: fresh.cuid },
      });
      expect((await comparisonRepo.findById(fresh.id))?.status).toBe("running");
    }));

  it("fails the pages of a comparison the time fallback ends", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seed();
      queueMocks.getJob.mockResolvedValue({ getState: async () => "active" });
      const old = await makePageComparison({
        projectId: project.id,
        trackedKeywordId: tracked.id,
        createdAt: new Date(NOW.getTime() - 7 * 3_600_000),
        pages: [
          {
            slot: 0,
            url: "https://meine-seite.example/a",
            domain: "meine-seite.example",
            status: "fetching",
          },
          {
            slot: 1,
            url: "https://rivale-beispiel.de/a",
            domain: "rivale-beispiel.de",
            status: "queued",
          },
        ],
      });

      const item = await createPageComparison(
        user.id,
        project.cuid,
        tracked.cuid,
        input,
        deps,
      );

      expect(item.status).toBe("running");
      expect((await comparisonRepo.findById(old.id))?.status).toBe("failed");
      const pages = await pageRepo.listByComparison(old.id);
      expect(pages.map((p) => [p.status, p.statusReason])).toEqual([
        ["failed", "internal"],
        ["failed", "internal"],
      ]);
    }));

  it("stops at the daily cap and starts over the next UTC day", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seed();
      for (let i = 0; i < PAGE_COMPARISON_DAILY_CAP; i += 1) {
        await makePageComparison({
          projectId: project.id,
          trackedKeywordId: tracked.id,
          status: "done",
          createdAt: new Date("2026-07-15T01:00:00.000Z"),
        });
      }

      await expect(
        createPageComparison(user.id, project.cuid, tracked.cuid, input, deps),
      ).rejects.toMatchObject({
        statusCode: 429,
        data: {
          code: "daily_cap_reached",
          cap: PAGE_COMPARISON_DAILY_CAP,
          resetsAt: "2026-07-16T00:00:00.000Z",
        },
      });

      const next = await createPageComparison(
        user.id,
        project.cuid,
        tracked.cuid,
        input,
        { now: () => new Date("2026-07-16T00:00:01.000Z") },
      );
      expect(next.status).toBe("running");
    }));

  it("frees the instance-wide bound of comparisons whose job is gone", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seed();
      for (let i = 0; i < MAX_QUEUED_COMPARISONS; i += 1) {
        const seeded = await seedKeyword({ keyword: `verwaist ${i}` });
        await makePageComparison({
          projectId: seeded.project.id,
          trackedKeywordId: seeded.tracked.id,
          createdAt: SECONDS_AGO(600),
        });
      }

      const item = await createPageComparison(
        user.id,
        project.cuid,
        tracked.cuid,
        input,
        deps,
      );

      expect(item.status).toBe("running");
      expect(await comparisonRepo.countRunning()).toBe(1);
    }));

  it("refuses with queue_busy when the queue is full", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seed();
      queueMocks.getJob.mockResolvedValue({ getState: async () => "waiting" });
      for (let i = 0; i < MAX_QUEUED_COMPARISONS; i += 1) {
        const seeded = await seedKeyword({ keyword: `schlange ${i}` });
        await makePageComparison({
          projectId: seeded.project.id,
          trackedKeywordId: seeded.tracked.id,
        });
      }

      await expect(
        createPageComparison(user.id, project.cuid, tracked.cuid, input, deps),
      ).rejects.toMatchObject({
        statusCode: 503,
        data: { code: "queue_busy", retryAfterSeconds: 300 },
      });
    }));

  it("fails the row when the job cannot be enqueued", () =>
    withCleanDb(async () => {
      const { user, project, tracked } = await seed();
      queueMocks.add.mockRejectedValueOnce(new Error("redis down"));

      await expect(
        createPageComparison(user.id, project.cuid, tracked.cuid, input, deps),
      ).rejects.toMatchObject({
        statusCode: 503,
        data: { code: "queue_unavailable" },
      });

      expect(await comparisonRepo.countRunning()).toBe(0);
    }));

  it("answers 404 for a stranger", () =>
    withCleanDb(async () => {
      const { project, tracked } = await seed();
      const stranger = await makeUser();
      await expect(
        createPageComparison(
          stranger.id,
          project.cuid,
          tracked.cuid,
          input,
          deps,
        ),
      ).rejects.toMatchObject({ statusCode: 404 });
    }));
});
