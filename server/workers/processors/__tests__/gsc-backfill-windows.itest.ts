import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { DelayedError, UnrecoverableError } from "bullmq";
import { and, eq, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDailyQuery,
  projectGscProperties,
  syncEvents,
  syncJobs,
} from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { makeGscProperty, makeProject, makeUser } from "#server/test/factories";

/**
 * The Search Console import in three-month windows: the processor against the
 * real database, with Google and the queues replaced.
 */

const redisMocks = vi.hoisted(() => ({
  set: vi.fn(async () => "OK"),
  del: vi.fn(async () => 1),
  get: vi.fn(async () => null),
  publish: vi.fn(async () => 1),
}));
const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  backfillAdd: vi.fn(),
  derive: vi.fn(async () => ({ id: "derive" })),
  discovery: vi.fn(async () => ({ id: "discovery" })),
  rollup: vi.fn(async () => ({ id: "rollup" })),
  refresh: vi.fn(async () => ({ upsertedCount: 0 })),
}));

vi.mock("ioredis", () => ({
  Redis: vi.fn(function () {
    return redisMocks;
  }),
}));
vi.mock("#server/utils/gsc-oauth", () => ({
  decryptToken: vi.fn(async (value: string) => value),
}));
vi.mock("../../lib/gsc-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/gsc-client")>()),
  GscClient: vi.fn(function () {
    return { query: mocks.query };
  }),
}));
vi.mock("../../lib/gsc-auth-expired-notification", () => ({
  notifyGscAuthExpired: vi.fn(),
}));
vi.mock("#server/workers/queues", () => ({
  queues: {
    gscBackfill: { add: mocks.backfillAdd },
    unassignedKeywordDerive: { add: mocks.derive },
    pageDiscovery: { add: mocks.discovery },
    brandRollup: { add: mocks.rollup },
  },
}));
vi.mock("#server/services/gsc/keyword-queries-refresh", () => ({
  refreshProjectKeywordQueriesForProject: mocks.refresh,
}));

const { processGscBackfill } = await import("../gsc-backfill");
const { GscClientError } = await import("../../lib/gsc-client");
const { queueGscBackfillRun } =
  await import("#server/services/gsc/backfill-sync");
const { getProjectGscSyncOverview } =
  await import("#server/services/gsc/sync-overview");

type Level =
  | "daily"
  | "daily_query"
  | "daily_page"
  | "daily_query_page"
  | "daily_country"
  | "daily_query_country"
  | "daily_page_country";

function fakeJob(data: Record<string, unknown>) {
  const job = {
    data: data as {
      projectGscPropertyId: number;
      projectId: number;
      level: Level;
      syncJobId: number;
      window: {
        index: number;
        count: number;
        startDate: string;
        endDate: string;
      };
      quotaDeferrals?: number;
    },
    token: "token",
    opts: { attempts: 3 },
    attemptsMade: 0,
    timestamp: Date.now(),
    updateProgress: vi.fn(async () => undefined),
    updateData: vi.fn(async (next: never) => {
      job.data = next;
    }),
    moveToDelayed: vi.fn(async () => undefined),
  };
  return job;
}
type FakeJob = ReturnType<typeof fakeJob>;

const DIMENSIONS: Record<Level, string[]> = {
  daily: [],
  daily_query: ["query"],
  daily_page: ["https://example.com/"],
  daily_query_page: ["query", "https://example.com/"],
  daily_country: ["deu"],
  daily_query_country: ["query", "deu"],
  daily_page_country: ["https://example.com/", "deu"],
};

const row = (day: string, level: Level, clicks = 1) => ({
  keys: [day, ...DIMENSIONS[level]],
  clicks,
  impressions: 10,
  ctr: 0.1,
  position: 2,
});

/** One row per window and level, dated with the window's first day. */
function answerWithOneRow() {
  mocks.query.mockImplementation(
    async (
      _url: string,
      level: Level,
      startDate: string,
      _end: string,
      startRow: number,
    ) => (startRow > 0 ? [] : [row(startDate, level)]),
  );
}

describeIntegration("processGscBackfill in windows", () => {
  const userId = "test-user-gsc-windows";
  let projectId: number;
  let propertyId: number;

  beforeEach(async () => {
    await truncateAll();
    for (const mock of Object.values(mocks)) mock.mockReset();
    mocks.derive.mockResolvedValue({ id: "derive" });
    mocks.discovery.mockResolvedValue({ id: "discovery" });
    mocks.rollup.mockResolvedValue({ id: "rollup" });
    mocks.refresh.mockResolvedValue({ upsertedCount: 0 });
    answerWithOneRow();

    await makeUser({ id: userId, email: "gsc-windows@example.com" });
    const project = await makeProject({
      userId,
      cuid: "test-gsc-windows",
      rootUrl: "https://example.com",
    });
    projectId = project.id;
    propertyId = (await makeGscProperty({ projectId, userId })).id;
  });

  afterAll(async () => {
    await truncateAll();
  });

  /** Queues a run and returns its jobs in the order they were added. */
  async function queueRun(months: number) {
    mocks.backfillAdd.mockClear();
    await queueGscBackfillRun({
      projectId,
      projectGscPropertyId: propertyId,
      backfillMonths: months,
    });
    return mocks.backfillAdd.mock.calls.map((call) => fakeJob(call[1]));
  }

  const find = (jobs: FakeJob[], level: Level, index: number) =>
    jobs.find(
      (job) => job.data.level === level && job.data.window.index === index,
    )!;

  async function levelRow(level: Level) {
    const rows = await db
      .select()
      .from(syncJobs)
      .where(
        and(
          eq(syncJobs.projectGscPropertyId, propertyId),
          eq(syncJobs.kind, `gsc-backfill:${level}`),
        ),
      )
      .orderBy(syncJobs.id);
    return rows.at(-1)!;
  }

  const events = async (type: string) =>
    (
      await db
        .select()
        .from(syncEvents)
        .where(eq(syncEvents.projectId, projectId))
    ).filter((event) => event.type === type);

  const queryRows = () =>
    db
      .select()
      .from(gscDailyQuery)
      .where(eq(gscDailyQuery.projectGscPropertyId, propertyId));

  const overview = () =>
    getProjectGscSyncOverview({
      projectCuid: "test-gsc-windows",
      userId,
      quotaStatusForEmail: async () => ({
        allowed: true,
        remaining: 1,
        resetAt: 1,
      }),
    });

  const run = (job: FakeJob) => processGscBackfill(job as never);

  it("holds an older window back until the newest one of all levels is settled, but not beyond 48 hours", async () => {
    const jobs = await queueRun(4);
    const older = find(jobs, "daily", 1);
    await run(find(jobs, "daily", 0));

    await expect(run(older)).rejects.toBeInstanceOf(DelayedError);
    expect(older.moveToDelayed).toHaveBeenCalledWith(
      expect.any(Number),
      "token",
    );
    expect(mocks.query).toHaveBeenCalledTimes(1);

    older.timestamp = Date.now() - 49 * 60 * 60_000;
    await expect(run(older)).resolves.toEqual({ success: true });
  });

  it("completes a level only with all windows, reports it once and runs the follow-ups after the first window and at the end", async () => {
    const jobs = await queueRun(4);
    for (const job of jobs.slice(0, 7)) await run(job);

    expect(await levelRow("daily_query")).toMatchObject({
      status: "running",
      completedAt: null,
      payload: { percentComplete: 50, totalRowsWritten: 1 },
    });
    expect(await events("gsc-backfill-complete")).toEqual([]);
    // Newest window: two keyword-query levels (daily_query, daily_query_page), two rollups, one derive, discovery.
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
    expect(mocks.rollup).toHaveBeenCalledTimes(2);
    expect(mocks.derive).toHaveBeenCalledTimes(1);
    expect(mocks.discovery).toHaveBeenCalledTimes(1);

    for (const job of jobs.slice(7)) await run(job);

    expect(await levelRow("daily_query")).toMatchObject({
      status: "completed",
      payload: { percentComplete: 100, totalRowsWritten: 2 },
    });
    expect(await events("gsc-backfill-complete")).toHaveLength(7);
    expect(mocks.refresh).toHaveBeenCalledTimes(3);
    const older = jobs[7]!.data.window;
    expect(mocks.refresh).toHaveBeenLastCalledWith(projectId, {
      startDate: older.startDate,
      endDate: older.endDate,
      propertyIds: [propertyId],
    });
    expect(mocks.discovery).toHaveBeenCalledTimes(1);
    expect(mocks.rollup).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({
        startDate: older.startDate,
        endDate: older.endDate,
      }),
      undefined,
    );
    expect(mocks.derive).toHaveBeenCalledTimes(2);
    expect(mocks.derive).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({
        startDate: older.startDate,
        endDate: older.endDate,
      }),
    );
  });

  it("keeps the recent data when an old window fails for good, shows failed, and heals on a retry", async () => {
    const jobs = await queueRun(7);
    const broken = find(jobs, "daily_query", 1);
    const answer = mocks.query.getMockImplementation()!;
    mocks.query.mockImplementation(async (...args: unknown[]) => {
      if (
        args[1] === "daily_query" &&
        args[2] === broken.data.window.startDate
      ) {
        throw new GscClientError("boom", "QUERY_ERROR");
      }
      return answer(...args);
    });

    for (const job of jobs) {
      if (job === broken) {
        await expect(run(job)).rejects.toThrow("boom");
        expect(await levelRow("daily_query")).toMatchObject({
          status: "running",
          errorMessage: "boom",
        });
        expect(await events("error")).toEqual([]);
        job.attemptsMade = 2;
        await expect(run(job)).rejects.toThrow("boom");
      } else {
        await run(job);
      }
    }

    expect(await levelRow("daily_query")).toMatchObject({
      status: "failed",
      errorMessage: "boom",
      payload: { windows: { done: [0, 2], failed: [1] } },
    });
    expect(await events("error")).toHaveLength(1);
    expect((await overview()).backfill.status).toBe("failed");
    expect((await queryRows()).map((entry) => entry.date)).toContain(
      find(jobs, "daily_query", 0).data.window.startDate,
    );
    // The window with totals but without queries is not derived: only the
    // oldest one is, next to the newest.
    const oldest = find(jobs, "daily", 2).data.window;
    expect(mocks.derive).toHaveBeenCalledTimes(2);
    expect(mocks.derive).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({
        startDate: oldest.startDate,
        endDate: oldest.endDate,
      }),
    );

    answerWithOneRow();
    broken.attemptsMade = 0;
    await run(broken);

    expect(await levelRow("daily_query")).toMatchObject({
      status: "completed",
      errorMessage: null,
      payload: { percentComplete: 100, windows: { failed: [] } },
    });
    expect((await overview()).backfill.status).toBe("completed");
    expect(await events("gsc-backfill-complete")).toHaveLength(7);
  });

  it("writes one error line per level for the same cause", async () => {
    const jobs = await queueRun(7);
    mocks.query.mockRejectedValue(new GscClientError("no", "ACCESS_DENIED"));

    for (const job of jobs.filter((job) => job.data.level === "daily")) {
      job.timestamp = 0;
      await expect(run(job)).rejects.toBeInstanceOf(UnrecoverableError);
    }

    expect(await events("error")).toHaveLength(1);
    expect(await levelRow("daily")).toMatchObject({
      status: "failed",
      payload: { windows: { failed: [0, 1, 2] } },
    });
  });

  it("defers a quota refusal in the middle of a window without spending an attempt, and the retry leaves no duplicates", async () => {
    const jobs = await queueRun(3);
    const job = find(jobs, "daily_query", 0);
    const day = job.data.window.startDate;
    const firstPage = Array.from({ length: 25_000 }, (_, index) => ({
      ...row(day, "daily_query"),
      keys: [day, `query ${index}`],
    }));
    let refuse = true;
    mocks.query.mockImplementation(
      async (
        _url: string,
        _level: string,
        _start: string,
        _end: string,
        startRow: number,
      ) => {
        if (startRow === 0) return firstPage;
        if (refuse) throw new GscClientError("quota", "QUOTA_ERROR");
        return [{ ...row(day, "daily_query"), keys: [day, "last query"] }];
      },
    );

    const before = Date.now();
    await expect(run(job)).rejects.toBeInstanceOf(DelayedError);

    expect(
      (job.moveToDelayed.mock.calls[0] as unknown[])[0],
    ).toBeGreaterThanOrEqual(before + 15 * 60_000);
    expect(job.attemptsMade).toBe(0);
    expect(job.data.quotaDeferrals).toBe(1);
    expect(await queryRows()).toHaveLength(25_000);
    expect(await levelRow("daily_query")).toMatchObject({
      status: "queued",
      errorMessage: "quota",
    });
    expect(await events("error")).toEqual([]);

    refuse = false;
    await run(job);

    expect(await queryRows()).toHaveLength(25_001);
    expect(await levelRow("daily_query")).toMatchObject({
      status: "completed",
      errorMessage: null,
      payload: { totalRowsWritten: 25_001 },
    });
  }, 60_000);

  it("gives up visibly once the deferrals are used up", async () => {
    const jobs = await queueRun(3);
    const job = find(jobs, "daily", 0);
    job.data.quotaDeferrals = 10;
    mocks.query.mockRejectedValue(new GscClientError("quota", "QUOTA_ERROR"));

    await expect(run(job)).rejects.toBeInstanceOf(UnrecoverableError);

    expect(job.moveToDelayed).not.toHaveBeenCalled();
    expect(job.data.quotaDeferrals).toBe(0);
    expect(await levelRow("daily")).toMatchObject({ status: "failed" });
    expect(await events("error")).toHaveLength(1);
  });

  it("does not fail a stored window when a follow-up fails, and repeats only the follow-up", async () => {
    const jobs = await queueRun(3);
    const job = find(jobs, "daily_query", 0);
    mocks.refresh.mockRejectedValueOnce(new Error("refresh broke"));

    await expect(run(job)).rejects.toThrow("refresh broke");
    expect(await levelRow("daily_query")).toMatchObject({
      status: "completed",
    });

    mocks.query.mockClear();
    await run(job);

    expect(mocks.query).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
  });

  it("yields no duplicates when a window is imported twice", async () => {
    const jobs = await queueRun(3);
    const job = find(jobs, "daily_query", 0);
    await run(job);
    await db.execute(
      sql`update sync_jobs set payload = jsonb_set(payload, '{windows,done}', '[]') where id = ${job.data.syncJobId}`,
    );

    await run(job);

    expect(mocks.query).toHaveBeenCalledTimes(2);
    expect(await queryRows()).toHaveLength(1);
  });

  it("skips jobs a newer run replaced, windowed and from before the windows", async () => {
    const [stale] = await queueRun(4);
    await queueRun(4);
    const legacy = fakeJob({
      projectGscPropertyId: propertyId,
      projectId,
      level: "daily",
    });

    for (const job of [stale!, legacy]) {
      await expect(run(job)).resolves.toEqual({
        success: true,
        skipped: "superseded",
      });
    }
    expect(mocks.query).not.toHaveBeenCalled();
    expect(await levelRow("daily")).toMatchObject({ status: "queued" });
  });

  it("leaves the new run's row alone when an old job was running during the reconnect", async () => {
    mocks.query.mockImplementationOnce(async () => {
      await queueRun(4);
      return [row("2024-03-05", "daily")];
    });

    await run(
      fakeJob({ projectGscPropertyId: propertyId, projectId, level: "daily" }),
    );

    expect(await levelRow("daily")).toMatchObject({
      status: "queued",
      payload: { windows: { total: 2, done: [], failed: [] } },
    });
  });

  it("shows a running import although a manual sync has completed", async () => {
    await db
      .update(projectGscProperties)
      .set({ backfillMonths: 4 })
      .where(eq(projectGscProperties.id, propertyId));
    const jobs = await queueRun(4);
    for (const job of jobs.slice(0, 7)) await run(job);
    await db.insert(syncJobs).values({
      cuid: "test-gsc-windows-incremental",
      projectId,
      projectGscPropertyId: propertyId,
      kind: "gsc-incremental",
      status: "completed",
      payload: { percentComplete: 100 },
    });

    const result = await overview();

    expect(result.backfill.status).toBe("running");
    expect(result.backfill.currentLevel).toBe("daily");
    expect(result.backfill.percentComplete).toBe(50);
    expect(result.backfill.plannedStartDate).toBe(
      jobs[7]!.data.window.startDate,
    );
  });
});
