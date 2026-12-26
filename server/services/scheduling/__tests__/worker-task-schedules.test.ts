import { describe, expect, it, vi } from "vitest";

describe("worker task schedules", () => {
  it("lists configured schedules with next run timestamps", async () => {
    const { listWorkerTaskSchedules } =
      await import("../worker-task-schedules");

    const schedules = listWorkerTaskSchedules(
      new Date("2026-06-05T10:00:00.000Z"),
    );

    expect(schedules.map((schedule) => schedule.id)).toEqual([
      "daily-page-discovery",
      "gsc-freshness-probe",
      "weekly-rendering-detection",
      "monthly-cloud-cwv",
      "monthly-t2-derivation",
      "daily-serp-tracking",
      "serp-catch-up",
      "monthly-dataforseo-locations-sync",
      "daily-ranking-alerts",
      "daily-recommendations",
      "weekly-ranking-summary",
      "daily-search-volume",
      "daily-onpage-rollup",
      "gsc-site-health",
      "daily-maintenance",
      "ga-incremental",
      "bing-sync",
      "daily-search-opportunities",
      "daily-backlink-archive",
      "daily-domain-watch",
      "weekly-ai-visibility",
    ]);
    expect(schedules[0]).toMatchObject({
      id: "daily-page-discovery",
      cronExpression: "0 2 * * *",
      taskName: "daily-page-discovery",
    });
    expect(schedules[0]?.nextRunAt).toEqual(expect.any(String));
  });

  it("derives a partial last-run status when one direct worker job succeeds and one fails", async () => {
    const { attachLastRunsToWorkerTaskSchedules, listWorkerTaskSchedules } =
      await import("../worker-task-schedules");

    const schedules = listWorkerTaskSchedules(
      new Date("2026-06-05T10:00:00.000Z"),
    );
    const enriched = attachLastRunsToWorkerTaskSchedules(schedules, [
      {
        createdAt: new Date("2026-06-05T13:25:24.000Z"),
        taskName: "gsc-freshness-probe",
        queueName: "gsc-freshness-probe",
        eventType: "completed",
        status: "success",
        cronExpression: null,
        triggeredBy: "admin-manual",
        durationMs: 2900,
        summary: { propertyId: 92 },
        errorMessage: null,
      },
      {
        createdAt: new Date("2026-06-05T13:25:24.000Z"),
        taskName: "gsc-freshness-probe",
        queueName: "gsc-freshness-probe",
        eventType: "failed",
        status: "failure",
        cronExpression: null,
        triggeredBy: "admin-manual",
        durationMs: 32,
        summary: null,
        errorMessage: "Invalid encrypted token format",
      },
      {
        createdAt: new Date("2026-06-05T13:25:21.000Z"),
        taskName: "gsc-freshness-probe",
        queueName: null,
        eventType: "completed",
        status: "success",
        cronExpression: "0 */3 * * *",
        triggeredBy: "admin-manual",
        durationMs: null,
        summary: { queued: 2, skipped: 0 },
        errorMessage: null,
      },
      {
        createdAt: new Date("2026-06-05T13:25:21.000Z"),
        taskName: "gsc-freshness-probe",
        queueName: null,
        eventType: "scheduled",
        status: "running",
        cronExpression: "0 */3 * * *",
        triggeredBy: "admin-manual",
        durationMs: null,
        summary: null,
        errorMessage: null,
      },
    ]);

    expect(
      enriched.find((schedule) => schedule.id === "gsc-freshness-probe")
        ?.lastRun,
    ).toMatchObject({
      status: "partial",
      startedAt: "2026-06-05T13:25:21.000Z",
      finishedAt: "2026-06-05T13:25:21.000Z",
      summary: {
        queued: 2,
        skipped: 0,
        succeeded: 1,
        failed: 1,
      },
    });
  });

  it("counts only the latest event per direct worker job in the last-run summary", async () => {
    const { attachLastRunsToWorkerTaskSchedules, listWorkerTaskSchedules } =
      await import("../worker-task-schedules");

    const schedules = listWorkerTaskSchedules(
      new Date("2026-06-05T10:00:00.000Z"),
    );
    const enriched = attachLastRunsToWorkerTaskSchedules(schedules, [
      {
        createdAt: new Date("2026-06-05T13:25:27.000Z"),
        taskName: "gsc-freshness-probe",
        queueName: "gsc-freshness-probe",
        jobId: "gsc-freshness-probe-manual-92-1780783200000",
        eventType: "completed",
        status: "success",
        cronExpression: null,
        triggeredBy: "admin-manual",
        projectId: 17,
        projectGscPropertyId: 92,
        pageId: null,
        durationMs: 2900,
        summary: { propertyId: 92 },
        errorMessage: null,
      },
      {
        createdAt: new Date("2026-06-05T13:25:24.000Z"),
        taskName: "gsc-freshness-probe",
        queueName: "gsc-freshness-probe",
        jobId: "gsc-freshness-probe-manual-92-1780783200000",
        eventType: "started",
        status: "running",
        cronExpression: null,
        triggeredBy: "admin-manual",
        projectId: 17,
        projectGscPropertyId: 92,
        pageId: null,
        durationMs: null,
        summary: null,
        errorMessage: null,
      },
      {
        createdAt: new Date("2026-06-05T13:25:21.000Z"),
        taskName: "gsc-freshness-probe",
        queueName: null,
        eventType: "completed",
        status: "success",
        cronExpression: "0 */3 * * *",
        triggeredBy: "admin-manual",
        durationMs: null,
        summary: { queued: 1, skipped: 0 },
        errorMessage: null,
      },
      {
        createdAt: new Date("2026-06-05T13:25:21.000Z"),
        taskName: "gsc-freshness-probe",
        queueName: null,
        eventType: "scheduled",
        status: "running",
        cronExpression: "0 */3 * * *",
        triggeredBy: "admin-manual",
        durationMs: null,
        summary: null,
        errorMessage: null,
      },
    ]);

    expect(
      enriched.find((schedule) => schedule.id === "gsc-freshness-probe")
        ?.lastRun,
    ).toMatchObject({
      status: "success",
      summary: {
        queued: 1,
        skipped: 0,
        succeeded: 1,
        failed: 0,
        running: 0,
      },
    });
  });

  it("derives the last run from direct CWV worker events when no schedule event exists", async () => {
    const { attachLastRunsToWorkerTaskSchedules, listWorkerTaskSchedules } =
      await import("../worker-task-schedules");

    const schedules = listWorkerTaskSchedules(
      new Date("2026-06-05T10:00:00.000Z"),
    );
    const enriched = attachLastRunsToWorkerTaskSchedules(schedules, [
      {
        createdAt: new Date("2026-06-06T00:00:37.000Z"),
        taskName: "cwv-on-discovery",
        queueName: "cwv-on-discovery",
        jobId: "cwv-on-discovery-157",
        eventType: "failed",
        status: "failure",
        cronExpression: null,
        triggeredBy: "page-discovery",
        projectId: 491,
        projectGscPropertyId: null,
        pageId: 157,
        durationMs: 22,
        summary: null,
        errorMessage: "Browserless request timeout",
      },
      {
        createdAt: new Date("2026-06-06T00:00:36.000Z"),
        taskName: "cwv-on-discovery",
        queueName: "cwv-on-discovery",
        jobId: "cwv-on-discovery-154",
        eventType: "started",
        status: "running",
        cronExpression: null,
        triggeredBy: "page-discovery",
        projectId: 488,
        projectGscPropertyId: null,
        pageId: 154,
        durationMs: null,
        summary: null,
        errorMessage: null,
      },
    ]);

    expect(
      enriched.find((schedule) => schedule.id === "monthly-cloud-cwv")?.lastRun,
    ).toMatchObject({
      status: "partial",
      startedAt: "2026-06-06T00:00:37.000Z",
      finishedAt: "2026-06-06T00:00:37.000Z",
      eventType: "failed",
      triggeredBy: "page-discovery",
      durationMs: 22,
      errorMessage: "Browserless request timeout",
      summary: {
        queued: null,
        skipped: null,
        succeeded: 0,
        failed: 1,
        running: 1,
      },
    });
  });

  it("queues a manual daily page discovery run with audit events", async () => {
    const findMany = vi.fn(async () => [
      { id: 1, gscConnection: { id: 10 } },
      { id: 2, gscConnection: null },
    ]);
    const add = vi.fn(async () => undefined);
    const recordAuditEvent = vi.fn(async () => true);

    const { triggerWorkerTaskSchedule } =
      await import("../worker-task-schedules");

    const result = await triggerWorkerTaskSchedule("daily-page-discovery", {
      listProperties: findMany,
      listProjects: vi.fn(),
      queues: {
        gscFreshnessProbe: { add: vi.fn() },
        gscIncremental: { add: vi.fn() },
        pageDiscovery: { add },
        renderingDetect: { add: vi.fn() },
        cwvScheduled: { add: vi.fn() },
        t2Derive: { add: vi.fn() },
        serpEnqueue: { add: vi.fn() },
        dataforseoLocationsSync: { add: vi.fn() },
        serpVolume: { add: vi.fn() },
      },
      recordAuditEvent,
      now: () => 1780783200000,
    });

    expect(result).toEqual({
      scheduleId: "daily-page-discovery",
      queued: 1,
      skipped: 1,
    });
    expect(add).toHaveBeenCalledWith("page-discovery-manual-1-1780783200000", {
      projectGscPropertyId: 1,
      discoverySources: ["gsc", "sitemap"],
      triggeredBy: "admin-manual",
    });
    expect(recordAuditEvent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        source: "admin",
        eventType: "scheduled",
        taskName: "daily-page-discovery",
        triggeredBy: "admin-manual",
        status: "running",
      }),
    );
    expect(recordAuditEvent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        source: "admin",
        eventType: "queued",
        taskName: "page-discovery",
        queueName: "page-discovery",
        projectGscPropertyId: 1,
        status: "pending",
      }),
    );
    expect(recordAuditEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: "admin",
        eventType: "completed",
        taskName: "daily-page-discovery",
        status: "success",
        summary: { queued: 1, skipped: 1 },
      }),
    );
  });

  it("queues a manual Search Console site health run, skipping properties that need a reconnect", async () => {
    const findMany = vi.fn(async () => [
      {
        id: 1,
        projectId: 100,
        gscConnection: { id: 10, reauthRequiredAt: null },
      },
      {
        id: 2,
        projectId: 101,
        gscConnection: { id: 11, reauthRequiredAt: new Date() },
      },
      { id: 3, projectId: 102, gscConnection: null },
    ]);
    const add = vi.fn(async () => undefined);
    const recordAuditEvent = vi.fn(async () => true);

    const { triggerWorkerTaskSchedule } =
      await import("../worker-task-schedules");

    const result = await triggerWorkerTaskSchedule("gsc-site-health", {
      listProperties: findMany as never,
      listProjects: vi.fn(),
      queues: { gscSiteHealth: { add } } as never,
      recordAuditEvent,
      now: () => 1780783200000,
    });

    expect(result).toEqual({
      scheduleId: "gsc-site-health",
      queued: 1,
      skipped: 2,
    });
    expect(add).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith(
      "gsc-site-health-1-2026-06-06",
      {
        projectGscPropertyId: 1,
        projectId: 100,
        triggeredBy: "admin-manual",
      },
      { jobId: "gsc-site-health-1-2026-06-06" },
    );
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "queued",
        queueName: "gsc-site-health",
        projectGscPropertyId: 1,
      }),
    );
  });

  it("queues a manual GSC freshness probe with audit events", async () => {
    const findMany = vi.fn(async () => [
      { id: 1, projectId: 100, gscConnection: { id: 10 } },
      { id: 2, projectId: 101, gscConnection: null },
    ]);
    const add = vi.fn(async () => undefined);
    const recordAuditEvent = vi.fn(async () => true);

    const { triggerWorkerTaskSchedule } =
      await import("../worker-task-schedules");

    const result = await triggerWorkerTaskSchedule("gsc-freshness-probe", {
      listProperties: findMany,
      listProjects: vi.fn(),
      queues: {
        gscFreshnessProbe: { add },
        gscIncremental: { add: vi.fn() },
        pageDiscovery: { add: vi.fn() },
        renderingDetect: { add: vi.fn() },
        cwvScheduled: { add: vi.fn() },
        t2Derive: { add: vi.fn() },
        serpEnqueue: { add: vi.fn() },
        dataforseoLocationsSync: { add: vi.fn() },
        serpVolume: { add: vi.fn() },
      },
      recordAuditEvent,
      now: () => 1780783200000,
    });

    expect(result).toEqual({
      scheduleId: "gsc-freshness-probe",
      queued: 1,
      skipped: 1,
    });
    expect(add).toHaveBeenCalledWith(
      "gsc-freshness-probe-manual-1-1780783200000",
      {
        projectGscPropertyId: 1,
        projectId: 100,
        triggeredBy: "admin-manual",
      },
      // RE-RECORDED: retry + retention are now the gsc-freshness-probe
      // queue's defaultJobOptions (server/workers/queues.ts). `priority` is
      // ordering rather than durability policy, so it stays at the call site.
      { priority: 5 },
    );
    expect(recordAuditEvent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        source: "admin",
        eventType: "queued",
        taskName: "gsc-freshness-probe",
        queueName: "gsc-freshness-probe",
        projectId: 100,
        projectGscPropertyId: 1,
        status: "pending",
      }),
    );
  });

  it("queues a manual daily SERP tracking run as a single fan-out job", async () => {
    const add = vi.fn(async () => undefined);
    const recordAuditEvent = vi.fn(async () => true);

    const { triggerWorkerTaskSchedule } =
      await import("../worker-task-schedules");

    const result = await triggerWorkerTaskSchedule("daily-serp-tracking", {
      listProperties: vi.fn(),
      listProjects: vi.fn(),
      queues: {
        gscFreshnessProbe: { add: vi.fn() },
        gscIncremental: { add: vi.fn() },
        pageDiscovery: { add: vi.fn() },
        renderingDetect: { add: vi.fn() },
        cwvScheduled: { add: vi.fn() },
        t2Derive: { add: vi.fn() },
        serpEnqueue: { add },
        dataforseoLocationsSync: { add: vi.fn() },
        serpVolume: { add: vi.fn() },
      },
      recordAuditEvent,
      now: () => 1780783200000,
    });

    expect(result).toEqual({
      scheduleId: "daily-serp-tracking",
      queued: 1,
      skipped: 0,
    });
    expect(add).toHaveBeenCalledWith("serp-enqueue-manual-1780783200000", {
      triggeredBy: "admin-manual",
    });
    expect(recordAuditEvent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        source: "admin",
        eventType: "queued",
        taskName: "serp-enqueue",
        queueName: "serp-enqueue",
        status: "pending",
      }),
    );
    expect(recordAuditEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: "admin",
        eventType: "completed",
        taskName: "daily-serp-tracking",
        status: "success",
        summary: { queued: 1, skipped: 0 },
      }),
    );
  });

  it("queues a manual SERP catch-up run on its own queue", async () => {
    const add = vi.fn(async () => undefined);
    const serpEnqueueAdd = vi.fn(async () => undefined);
    const recordAuditEvent = vi.fn(async () => true);

    const { triggerWorkerTaskSchedule } =
      await import("../worker-task-schedules");

    const result = await triggerWorkerTaskSchedule("serp-catch-up", {
      listProperties: vi.fn(),
      listProjects: vi.fn(),
      queues: {
        serpEnqueue: { add: serpEnqueueAdd },
        serpCatchUp: { add },
      } as never,
      recordAuditEvent,
      now: () => 1780783200000,
    });

    expect(result).toEqual({
      scheduleId: "serp-catch-up",
      queued: 1,
      skipped: 0,
    });
    expect(add).toHaveBeenCalledWith("serp-catch-up-manual-1780783200000", {
      triggeredBy: "admin-manual",
    });
    expect(serpEnqueueAdd).not.toHaveBeenCalled();
  });

  it("queues a manual search opportunities run as a single fan-out job", async () => {
    const add = vi.fn(async () => undefined);
    const recordAuditEvent = vi.fn(async () => true);

    const { triggerWorkerTaskSchedule } =
      await import("../worker-task-schedules");

    const result = await triggerWorkerTaskSchedule(
      "daily-search-opportunities",
      {
        listProperties: vi.fn(),
        listProjects: vi.fn(),
        queues: { searchOpportunities: { add } } as never,
        recordAuditEvent,
        now: () => 1780783200000,
      },
    );

    expect(result).toEqual({
      scheduleId: "daily-search-opportunities",
      queued: 1,
      skipped: 0,
    });
    expect(add).toHaveBeenCalledWith(
      "search-opportunities-manual-1780783200000",
      { triggeredBy: "admin-manual" },
    );
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "queued",
        queueName: "search-opportunities",
      }),
    );
  });

  it("queues a manual Google Analytics sync, skipping properties that cannot sync", async () => {
    const ok = {
      id: 1,
      projectId: 100,
      backfillStatus: "completed",
      gaConnectionId: 9,
    };
    const add = vi.fn(async () => undefined);
    const recordAuditEvent = vi.fn(async () => true);

    const { triggerWorkerTaskSchedule } =
      await import("../worker-task-schedules");

    const result = await triggerWorkerTaskSchedule("ga-incremental", {
      listProperties: vi.fn(),
      listProjects: vi.fn(),
      listGaProperties: vi.fn(async () => [
        {
          ...ok,
          disconnectedAt: null,
          gaConnection: { reauthRequiredAt: null },
        },
        {
          ...ok,
          id: 2,
          disconnectedAt: null,
          gaConnection: { reauthRequiredAt: new Date() },
        },
        {
          ...ok,
          id: 3,
          disconnectedAt: null,
          backfillStatus: "running",
          gaConnection: { reauthRequiredAt: null },
        },
        { ...ok, id: 4, disconnectedAt: new Date(), gaConnection: null },
      ]) as never,
      queues: { gaIncremental: { add } } as never,
      recordAuditEvent,
      now: () => 1780783200000,
    });

    expect(result).toEqual({
      scheduleId: "ga-incremental",
      queued: 1,
      skipped: 3,
    });
    expect(add).toHaveBeenCalledWith(
      "ga-incremental-manual-1-1780783200000",
      { analyticsSourceId: 1, projectId: 100, triggeredBy: "admin-manual" },
      { jobId: "ga-incremental-manual-1-1780783200000" },
    );
  });

  it("queues a manual Bing sync per usable site and counts the left-out ones as skipped", async () => {
    const add = vi.fn(async () => undefined);
    const recordAuditEvent = vi.fn(async () => true);

    const { triggerWorkerTaskSchedule } =
      await import("../worker-task-schedules");

    const result = await triggerWorkerTaskSchedule("bing-sync", {
      listProperties: vi.fn(),
      listProjects: vi.fn(),
      listBingSites: vi.fn(async () => ({
        sites: [
          { id: 5, projectId: 100 },
          { id: 6, projectId: 101 },
        ],
        skipped: 2,
      })) as never,
      queues: { bingSync: { add } } as never,
      recordAuditEvent,
      now: () => 1780783200000,
    });

    expect(result).toEqual({ scheduleId: "bing-sync", queued: 2, skipped: 2 });
    expect(add).toHaveBeenCalledWith(
      "bing-sync-manual-5-1780783200000",
      { projectId: 100, siteId: 5, trigger: "manual" },
      { jobId: "bing-sync-manual-5-1780783200000", priority: 5 },
    );
    expect(recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "queued",
        queueName: "bing-sync",
        projectId: 101,
        status: "pending",
      }),
    );
  });

  it("queues a manual daily search volume run as a single fan-out job", async () => {
    const add = vi.fn(async () => undefined);
    const recordAuditEvent = vi.fn(async () => true);

    const { triggerWorkerTaskSchedule } =
      await import("../worker-task-schedules");

    const result = await triggerWorkerTaskSchedule("daily-search-volume", {
      listProperties: vi.fn(),
      listProjects: vi.fn(),
      queues: {
        gscFreshnessProbe: { add: vi.fn() },
        gscIncremental: { add: vi.fn() },
        pageDiscovery: { add: vi.fn() },
        renderingDetect: { add: vi.fn() },
        cwvScheduled: { add: vi.fn() },
        t2Derive: { add: vi.fn() },
        serpEnqueue: { add: vi.fn() },
        dataforseoLocationsSync: { add: vi.fn() },
        serpVolume: { add },
      },
      recordAuditEvent,
      now: () => 1780783200000,
    });

    expect(result).toEqual({
      scheduleId: "daily-search-volume",
      queued: 1,
      skipped: 0,
    });
    expect(add).toHaveBeenCalledWith("serp-volume-manual-1780783200000", {
      triggeredBy: "admin-manual",
    });
  });

  it("queues a manual DataForSEO locations/languages sync as a single fan-out job", async () => {
    const add = vi.fn(async () => undefined);
    const recordAuditEvent = vi.fn(async () => true);

    const { triggerWorkerTaskSchedule } =
      await import("../worker-task-schedules");

    const result = await triggerWorkerTaskSchedule(
      "monthly-dataforseo-locations-sync",
      {
        listProperties: vi.fn(),
        listProjects: vi.fn(),
        queues: {
          gscFreshnessProbe: { add: vi.fn() },
          gscIncremental: { add: vi.fn() },
          pageDiscovery: { add: vi.fn() },
          renderingDetect: { add: vi.fn() },
          cwvScheduled: { add: vi.fn() },
          t2Derive: { add: vi.fn() },
          serpEnqueue: { add: vi.fn() },
          dataforseoLocationsSync: { add },
          serpVolume: { add: vi.fn() },
        },
        recordAuditEvent,
        now: () => 1780783200000,
      },
    );

    expect(result).toEqual({
      scheduleId: "monthly-dataforseo-locations-sync",
      queued: 1,
      skipped: 0,
    });
    expect(add).toHaveBeenCalledWith(
      "dataforseo-locations-sync-manual-1780783200000",
      { triggeredBy: "admin-manual" },
    );
    expect(recordAuditEvent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: "admin",
        eventType: "completed",
        taskName: "monthly-dataforseo-locations-sync",
        status: "success",
        summary: { queued: 1, skipped: 0 },
      }),
    );
  });

  it("does not queue manual jobs when the initial audit event cannot be persisted", async () => {
    const add = vi.fn(async () => undefined);
    const recordAuditEvent = vi.fn(async () => false);

    const { triggerWorkerTaskSchedule } =
      await import("../worker-task-schedules");

    await expect(
      triggerWorkerTaskSchedule("daily-page-discovery", {
        listProperties: vi.fn(async () => [
          { id: 1, gscConnection: { id: 10 } },
        ]),
        listProjects: vi.fn(),
        queues: {
          gscFreshnessProbe: { add: vi.fn() },
          gscIncremental: { add: vi.fn() },
          pageDiscovery: { add },
          renderingDetect: { add: vi.fn() },
          cwvScheduled: { add: vi.fn() },
          t2Derive: { add: vi.fn() },
          serpVolume: { add: vi.fn() },
        },
        recordAuditEvent,
      }),
    ).rejects.toThrow("Worker task audit event could not be persisted");

    expect(add).not.toHaveBeenCalled();
  });
});
