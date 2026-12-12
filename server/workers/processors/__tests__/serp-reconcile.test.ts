import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("drizzle-orm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("drizzle-orm")>();
  return {
    ...actual,
    gt: vi.fn(actual.gt),
    lt: vi.fn(actual.lt),
  };
});

const mocks = vi.hoisted(() => ({
  db: { select: vi.fn(), update: vi.fn() },
  fetchReadySerpTasks: vi.fn(async () => [] as { id: string; tag: string }[]),
  fetchSerpTaskResult: vi.fn(async (_id: string) => ({})),
  fetchReadyVolumeTasks: vi.fn(async () => [] as { id: string; tag: string }[]),
  fetchVolumeTaskResult: vi.fn(async (_id: string) => ({})),
  importSerpResult: vi.fn(async () => ({ ok: true }) as const),
  importVolumeResult: vi.fn(async () => ({ rows: 0, upserted: 0 })),
  recordWorkerTaskEvent: vi.fn(async () => true),
  captureError: vi.fn(),
  fillMissingMeasurements: vi.fn(async () => ({ dates: [], inserted: 0 })),
  recordAbandonedTasks: vi.fn(async () => undefined),
  importSerpPreviewTaskById: vi.fn(async (_id: string) => ({
    ok: true as const,
    state: "ok" as const,
  })),
  listPostedPreviewTaskIds: vi.fn(async (_ids: string[]) => new Set<string>()),
  sweepSerpPreviews: vi.fn(async () => ({
    stale: 0,
    abandoned: 0,
    closed: 0,
    failures: 0,
  })),
}));

vi.mock("#server/db", () => ({ db: mocks.db }));
vi.mock("#server/services/serp/import", () => ({
  importSerpResult: mocks.importSerpResult,
  importVolumeResult: mocks.importVolumeResult,
}));
vi.mock("#server/services/research/serp-preview", () => ({
  importSerpPreviewTaskById: mocks.importSerpPreviewTaskById,
  listPostedPreviewTaskIds: mocks.listPostedPreviewTaskIds,
  sweepSerpPreviews: mocks.sweepSerpPreviews,
}));
vi.mock("#server/services/serp/measurement", () => ({
  fillMissingMeasurements: mocks.fillMissingMeasurements,
  recordAbandonedTasks: mocks.recordAbandonedTasks,
}));
vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: mocks.recordWorkerTaskEvent,
}));
vi.mock("#server/infra/sentry", () => ({
  captureError: mocks.captureError,
}));
vi.mock("../../lib/serp/dataforseo", () => ({
  DataForSeoSerpProvider: vi.fn(function () {
    return {
      fetchReadySerpTasks: mocks.fetchReadySerpTasks,
      fetchSerpTaskResult: mocks.fetchSerpTaskResult,
      fetchReadyVolumeTasks: mocks.fetchReadyVolumeTasks,
      fetchVolumeTaskResult: mocks.fetchVolumeTaskResult,
    };
  }),
}));

function selectChain(result: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => Promise.resolve(result));
  return chain;
}

function updateReturningChain(result: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.set = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.returning = vi.fn(() => Promise.resolve(result));
  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.db.select.mockReturnValue(selectChain([]));
  mocks.db.update.mockReturnValue(updateReturningChain([]));
});

describe("processSerpReconcile", () => {
  it("imports every ready SERP task and every ready volume task (sweep 1)", async () => {
    mocks.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "s-1", tag: "run:1" },
      { id: "s-2", tag: "run:2" },
    ]);
    mocks.fetchReadyVolumeTasks.mockResolvedValueOnce([{ id: "v-1", tag: "" }]);

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(mocks.fetchSerpTaskResult).toHaveBeenCalledWith("s-1");
    expect(mocks.fetchSerpTaskResult).toHaveBeenCalledWith("s-2");
    expect(mocks.fetchVolumeTaskResult).toHaveBeenCalledWith("v-1");
    expect(mocks.importSerpResult).toHaveBeenCalledTimes(2);
    expect(mocks.importVolumeResult).toHaveBeenCalledTimes(1);
    expect(result.tasksReadySerp).toBe(2);
    expect(result.tasksReadyVolume).toBe(1);
  });

  it("continues the sweep when one task_get fails (per-task try/catch)", async () => {
    mocks.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "bad", tag: "run:1" },
      { id: "good", tag: "run:2" },
    ]);
    mocks.fetchSerpTaskResult.mockImplementationOnce(async () => {
      throw new Error("boom");
    });

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(mocks.importSerpResult).toHaveBeenCalledTimes(1);
    expect(result.failures).toBe(1);
    expect(mocks.captureError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: expect.objectContaining({
          queue: "serp-reconcile",
          taskName: "serp-reconcile-tasks-ready",
          providerTaskId: "bad",
        }),
      }),
    );
  });

  it("imports a ready preview task of this instance through the preview path only", async () => {
    mocks.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "pv-1", tag: "rhpv|abc123|1" },
    ]);
    mocks.listPostedPreviewTaskIds.mockResolvedValueOnce(new Set(["pv-1"]));

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(mocks.importSerpPreviewTaskById).toHaveBeenCalledWith("pv-1");
    expect(mocks.importSerpResult).not.toHaveBeenCalled();
    expect(mocks.fetchSerpTaskResult).not.toHaveBeenCalled();
    expect(result.previewImported).toBe(1);
    expect(result.foreignSkipped).toBe(0);
  });

  it("leaves a preview-tagged task without a posted read unfetched", async () => {
    mocks.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "pv-other", tag: "rhpv|zzz999|2" },
    ]);

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(mocks.importSerpPreviewTaskById).not.toHaveBeenCalled();
    expect(mocks.importSerpResult).not.toHaveBeenCalled();
    expect(mocks.fetchSerpTaskResult).not.toHaveBeenCalled();
    expect(result.previewImported).toBe(0);
    expect(result.foreignSkipped).toBe(1);
  });

  it("still skips a foreign task that is neither Rankheld nor preview form", async () => {
    mocks.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "other-tool", tag: "someone-else" },
    ]);

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(mocks.fetchSerpTaskResult).not.toHaveBeenCalled();
    expect(result.foreignSkipped).toBe(1);
  });

  it("runs the preview work after the measurement sweeps and caps the ready previews it imports", async () => {
    mocks.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "s-1", tag: "5:3" },
      ...Array.from({ length: 40 }, (_, index) => ({
        id: `pv-${index}`,
        tag: `rhpv|abc123|${(index % 3) + 1}`,
      })),
    ]);
    mocks.listPostedPreviewTaskIds.mockResolvedValueOnce(
      new Set(Array.from({ length: 40 }, (_, index) => `pv-${index}`)),
    );

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    // Rank tracking first: the measurement import and the missing-measurement fill
    // come before the first preview fetch and before the preview sweep.
    const firstPreview =
      mocks.importSerpPreviewTaskById.mock.invocationCallOrder[0]!;
    expect(mocks.importSerpResult.mock.invocationCallOrder[0]!).toBeLessThan(
      firstPreview,
    );
    expect(
      mocks.fillMissingMeasurements.mock.invocationCallOrder[0]!,
    ).toBeLessThan(firstPreview);
    expect(firstPreview).toBeLessThan(
      mocks.sweepSerpPreviews.mock.invocationCallOrder[0]!,
    );
    // At most 25 per run; the rest wait for the next run.
    expect(mocks.importSerpPreviewTaskById).toHaveBeenCalledTimes(25);
    expect(result.previewImported).toBe(25);
  });

  it("reports the preview sweep of stale and abandoned reads", async () => {
    mocks.sweepSerpPreviews.mockResolvedValueOnce({
      stale: 2,
      abandoned: 1,
      closed: 1,
      failures: 0,
    });

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(result.previewStale).toBe(2);
    expect(result.previewAbandoned).toBe(1);
  });

  it("directly task_gets stale serp_task_log rows (sweep 2)", async () => {
    mocks.db.select.mockReturnValueOnce(
      selectChain([{ providerTaskId: "stale-task" }]),
    );

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(mocks.fetchSerpTaskResult).toHaveBeenCalledWith("stale-task");
    expect(result.staleDirect).toBe(1);
  });

  it("marks give-up rows abandoned and emits one aggregate alert (sweep 3)", async () => {
    mocks.db.update.mockReturnValueOnce(
      updateReturningChain([
        { providerTaskId: "gone-1" },
        { providerTaskId: "gone-2" },
      ]),
    );

    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(result.abandoned).toBe(2);
    // every abandoned task also becomes a `failed`/timeout measurement row
    expect(mocks.recordAbandonedTasks).toHaveBeenCalledTimes(1);
    expect(mocks.recordWorkerTaskEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        taskName: "serp-reconcile-give-up",
        status: "failure",
        summary: expect.objectContaining({
          abandonedCount: 2,
          sampleTaskIds: ["gone-1", "gone-2"],
        }),
      }),
    );
  });

  it("emits no give-up alert when nothing crosses the window", async () => {
    const { processSerpReconcile } = await import("../serp-reconcile");
    const result = await processSerpReconcile({ data: {} });

    expect(result.abandoned).toBe(0);
    expect(mocks.recordWorkerTaskEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ taskName: "serp-reconcile-give-up" }),
    );
  });

  it("bounds sweep 2 to a 3-day give-up window so zombie rows stop being retried", async () => {
    mocks.db.select.mockReturnValueOnce(selectChain([]));

    const { serpTaskLog } = await import("#server/db/schema.postgres");
    const { gt, lt } = await import("drizzle-orm");
    const { processSerpReconcile } = await import("../serp-reconcile");

    const before = Date.now();
    await processSerpReconcile({ data: {} });
    const after = Date.now();

    expect(lt).toHaveBeenCalled();
    expect(gt).toHaveBeenCalled();

    const [ltColumn, ltCutoff] = (lt as unknown as ReturnType<typeof vi.fn>)
      .mock.calls[0] as [unknown, Date];
    const [gtColumn, gtCutoff] = (gt as unknown as ReturnType<typeof vi.fn>)
      .mock.calls[0] as [unknown, Date];

    // Both bounds apply to enqueuedAt.
    expect(ltColumn).toBe(serpTaskLog.enqueuedAt);
    expect(gtColumn).toBe(serpTaskLog.enqueuedAt);

    // Upper bound (lt) ~30 minutes ago; lower bound (gt) ~3 days ago. The
    // upper-tolerance slack is the wall-clock gap between the cutoff's
    // new Date() (computed inside the sweeps) and the `after` capture; kept
    // generous because under full-suite parallel load event-loop scheduling
    // can delay the return well past a second. Slack this size still catches
    // unit errors (30 min vs 3 days differ 100x).
    const staleMs = 30 * 60 * 1000;
    const giveUpMs = 3 * 24 * 60 * 60 * 1000;
    const slackMs = 5000;
    // Direction matters here, and it was inverted: the cutoff is computed from
    // a `new Date()` taken INSIDE the sweep, so before <= now <= after, and
    //   before - cutoff = staleMs - (now - before)  <= staleMs
    //   after  - cutoff = staleMs + (after - now)   >= staleMs
    // The old assertions asserted the opposite of each, and passed only while
    // the clock happened not to tick between `before` and the sweep's own
    // `new Date()`. Under load it ticked and the test failed at 1799999 vs
    // 1800000 — a one-millisecond flake, not a unit error.
    expect(before - ltCutoff.getTime()).toBeLessThanOrEqual(staleMs);
    expect(before - ltCutoff.getTime()).toBeGreaterThanOrEqual(
      staleMs - slackMs,
    );
    expect(after - ltCutoff.getTime()).toBeGreaterThanOrEqual(staleMs);
    expect(after - ltCutoff.getTime()).toBeLessThanOrEqual(staleMs + slackMs);
    expect(before - gtCutoff.getTime()).toBeLessThanOrEqual(giveUpMs);
    expect(before - gtCutoff.getTime()).toBeGreaterThanOrEqual(
      giveUpMs - slackMs,
    );
    expect(after - gtCutoff.getTime()).toBeGreaterThanOrEqual(giveUpMs);
    expect(after - gtCutoff.getTime()).toBeLessThanOrEqual(giveUpMs + slackMs);

    // The lower bound is strictly older than the upper bound (3 days > 30 min).
    expect(gtCutoff.getTime()).toBeLessThan(ltCutoff.getTime());
  });
});
