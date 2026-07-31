import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { workerTaskEvents } from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { captureLogs } from "#server/test/log-capture";
import { makeGscProperty, makeProject, makeUser } from "#server/test/factories";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of every
 * exported scheduler in server/workers/lib/cron-scheduler.ts before it is
 * rewired onto the service layer. Do not "fix" anything found here; a bug
 * pinned as-is is reported separately for a sanctioned re-record.
 *
 * server/workers/lib/cron-scheduler.test.ts (pre-existing, untouched) already
 * covers `scheduleDailyPageDiscovery` and `scheduleGscFreshnessProbe` as pure
 * unit tests with a fully mocked `db`. This suite is complementary: it runs
 * against a REAL seeded Postgres database (truncated + refilled per test) so
 * the fan-out queries (`db.query.projectGscProperties.findMany`,
 * `db.query.projects.findMany`) and the `worker_task_events` audit rows they
 * produce are exercised for real, not asserted against a mock's call args.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why
 * ---------------------------------------------------------------------
 * 1. "croner" — the whole module is replaced. The mock `Cron(pattern,
 *    callback)` records every `{ pattern, callback }} pair it is invoked
 *    with (in registration order) onto a hoisted array, and returns a
 *    `{ stop: vi.fn() }` handle. Tests advance the schedule by invoking the
 *    captured `callback()` directly instead of waiting on real cron timing.
 *    Setting the hoisted `cronShouldThrowOnce` flag makes the NEXT `Cron(...)`
 *    call throw synchronously, to pin the (five of nine) schedulers whose
 *    setup is wrapped in an outer try/catch that logs and rethrows, versus
 *    the (four of nine) that have no such wrapper and let the throw
 *    propagate unlogged.
 *
 * 2. "../../queues" — every queue used by this file is replaced with an
 *    object exposing only `.add` as a `vi.fn()`. A real BullMQ `Queue` needs
 *    a working ioredis connection surface (`duplicate()`, blocking clients,
 *    etc.) that a plain `ioredis` mock cannot provide, so mocking `../queues`
 *    directly (like the sibling processor suites) is the boundary, not
 *    `ioredis` for this half of the graph.
 *
 * 3. "ioredis" — module-wide shared mock (`redisMocks`: `set`, `del`, `get`,
 *    `publish`, all `vi.fn()`). `#server/services/observability/worker-task-audit.ts`
 *    (imported by the scheduler, NOT mocked) constructs its own
 *    `new Redis()` at module load to publish every audit event to
 *    `admin:worker-task-events`; this is what that publish call resolves
 *    against instead of a real Redis connection. `recordWorkerTaskEvent`
 *    itself is deliberately NOT mocked: its `db.insert(workerTaskEvents)`
 *    write runs for real, which is what lets these tests assert on rows
 *    read back from the database instead of a mock's call args.
 *
 * `#server/db` is NOT mocked — `db.query.projectGscProperties.findMany` and
 * `db.query.projects.findMany` run for real against rows seeded via
 * server/test/factories.ts.
 *
 * Clock: `vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] })`, TZ=UTC.
 * Every job id in this file is built from `Date.now()`, so pinning the clock
 * makes every job id a fixed, assertable string. NOTE (pinned split, not a
 * bug): `worker_task_events.created_at` is a Postgres `DEFAULT now()` column
 * the insert never sets explicitly — it is stamped by the REAL database wall
 * clock, not by the fake-timer instant `FIXED_NOW`. One test below asserts
 * on this directly.
 */

const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");
const NOW_MS = FIXED_NOW.getTime();

const redisMocks = vi.hoisted(() => ({
  set: vi.fn(async () => "OK"),
  del: vi.fn(async () => 1),
  get: vi.fn(async () => null),
  publish: vi.fn(async () => 1),
}));

const queueMocks = vi.hoisted(() => ({
  serpEnqueue: { add: vi.fn(async () => ({ id: "job" })) },
  serpReconcile: { add: vi.fn(async () => ({ id: "job" })) },
  serpVolume: { add: vi.fn(async () => ({ id: "job" })) },
  dataforseoLocationsSync: { add: vi.fn(async () => ({ id: "job" })) },
  pageDiscovery: { add: vi.fn(async () => ({ id: "job" })) },
  gscFreshnessProbe: { add: vi.fn(async () => ({ id: "job" })) },
  renderingDetect: { add: vi.fn(async () => ({ id: "job" })) },
  cwvScheduled: { add: vi.fn(async () => ({ id: "job" })) },
  t2Derive: { add: vi.fn(async () => ({ id: "job" })) },
}));

const cronState = vi.hoisted(() => ({
  registrations: [] as { pattern: string; callback: () => Promise<void> }[],
  throwOnce: false,
}));

vi.mock("ioredis", () => ({
  // A `function`, not an arrow: production code calls `new Redis(...)`, and
  // vitest 4 invokes the mock implementation with `new` directly. Arrow
  // functions have no [[Construct]], so an arrow throws "is not a constructor".
  Redis: vi.fn(function () {
    return redisMocks;
  }),
}));

vi.mock("../../queues", () => ({ queues: queueMocks }));

vi.mock("croner", () => ({
  // A `function`, not an arrow: production code calls `new Cron(...)`, and
  // vitest 4 invokes the mock implementation with `new` directly. Arrow
  // functions have no [[Construct]], so an arrow throws "is not a constructor".
  Cron: vi.fn(function (pattern: string, callback: () => Promise<void>) {
    if (cronState.throwOnce) {
      cronState.throwOnce = false;
      throw new Error("croner setup failed");
    }
    cronState.registrations.push({ pattern, callback });
    return { pattern, stop: vi.fn() };
  }),
}));

const scheduler = await import("../cron-scheduler");

function lastRegistration() {
  const reg = cronState.registrations.at(-1);
  if (!reg) throw new Error("no Cron registration captured");
  return reg;
}

async function auditRowsFor(taskName: string) {
  return db
    .select()
    .from(workerTaskEvents)
    .where(eq(workerTaskEvents.taskName, taskName))
    .orderBy(workerTaskEvents.id);
}

describeIntegration("cron-scheduler characterization", () => {
  beforeEach(async () => {
    await truncateAll();
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    cronState.registrations = [];
    cronState.throwOnce = false;
    for (const q of Object.values(queueMocks)) {
      q.add.mockReset().mockResolvedValue({ id: "job" });
    }
    redisMocks.set.mockClear();
    redisMocks.del.mockClear();
    redisMocks.get.mockClear();
    redisMocks.publish.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await truncateAll();
  });

  // -----------------------------------------------------------------------
  // Group A: single-job "fan-enqueue" schedulers (no DB read on trigger).
  // -----------------------------------------------------------------------
  const SIMPLE_SCHEDULES = [
    {
      fn: "scheduleDailySerpTracking" as const,
      cronExpr: "0 4 * * *",
      taskName: "daily-serp-tracking",
      triggeredBy: "daily-cron",
      queueKey: "serpEnqueue" as const,
      jobId: `serp-enqueue-cron-${NOW_MS}`,
      payload: { triggeredBy: "daily-cron" },
    },
    {
      fn: "scheduleSerpReconcile" as const,
      cronExpr: "*/30 * * * *",
      taskName: "serp-reconcile",
      triggeredBy: "thirty-minute-cron",
      queueKey: "serpReconcile" as const,
      jobId: `serp-reconcile-cron-${NOW_MS}`,
      payload: { triggeredBy: "thirty-minute-cron" },
    },
    {
      fn: "scheduleDailySearchVolume" as const,
      cronExpr: "0 6 * * *",
      taskName: "daily-search-volume",
      triggeredBy: "daily-cron",
      queueKey: "serpVolume" as const,
      jobId: `serp-volume-enqueue-cron-${NOW_MS}`,
      payload: { triggeredBy: "daily-cron" },
    },
    {
      fn: "scheduleMonthlyDataForSeoLocationsSync" as const,
      cronExpr: "0 5 1 * *",
      taskName: "monthly-dataforseo-locations-sync",
      triggeredBy: "monthly-cron",
      queueKey: "dataforseoLocationsSync" as const,
      jobId: `dataforseo-locations-sync-cron-${NOW_MS}`,
      payload: { triggeredBy: "monthly-cron" },
    },
  ];

  // RE-RECORDED: these calls used to repeat
  // `{ attempts: 2, backoff: { type: "exponential", delay: 5000 },
  // removeOnComplete: true }` at all nine cron sites. That object is now the
  // queues' `defaultJobOptions` (server/workers/queues.ts), so the scheduler
  // passes no options at all and BullMQ merges the policy in. The assertion
  // that the policy is what we think it is lives in
  // server/workers/queues.test.ts, where it can cover all 16 queues at once
  // rather than only the ones a cron happens to touch.

  it.each(SIMPLE_SCHEDULES)(
    "$fn: registers cron pattern $cronExpr and enqueues exactly one job with a pinned jobId + payload + opts, recording scheduled -> completed audit rows",
    async (cfg) => {
      await scheduler[cfg.fn]();
      const { pattern, callback } = lastRegistration();
      expect(pattern).toBe(cfg.cronExpr);

      await callback();

      expect(queueMocks[cfg.queueKey].add).toHaveBeenCalledTimes(1);
      expect(queueMocks[cfg.queueKey].add).toHaveBeenCalledWith(
        cfg.jobId,
        cfg.payload,
      );

      const rows = await auditRowsFor(cfg.taskName);
      expect(rows).toHaveLength(2);
      expect(rows[0]).toEqual(
        expect.objectContaining({
          source: "cron",
          eventType: "scheduled",
          taskName: cfg.taskName,
          cronExpression: cfg.cronExpr,
          triggeredBy: cfg.triggeredBy,
          status: "running",
        }),
      );
      expect(rows[1]).toEqual(
        expect.objectContaining({
          eventType: "completed",
          status: "success",
          summary: { queued: 1 },
        }),
      );
      // Pinned split: created_at is DB DEFAULT now(), NOT the fake-timer instant.
      expect(rows[0]!.createdAt.getTime()).not.toBe(NOW_MS);
    },
  );

  it.each(SIMPLE_SCHEDULES)(
    "$fn: when the enqueue itself rejects, the trigger does NOT throw and records a `failed` audit row with the error message",
    async (cfg) => {
      await scheduler[cfg.fn]();
      const { callback } = lastRegistration();
      queueMocks[cfg.queueKey].add.mockRejectedValueOnce(
        new Error("queue unavailable"),
      );

      await expect(callback()).resolves.toBeUndefined();

      const rows = await auditRowsFor(cfg.taskName);
      expect(rows).toHaveLength(2); // scheduled + failed (no "completed" row)
      expect(rows[1]).toEqual(
        expect.objectContaining({
          eventType: "failed",
          status: "failure",
          errorMessage: "queue unavailable",
        }),
      );
    },
  );

  it.each(SIMPLE_SCHEDULES)(
    "$fn: has NO overlap/dedup guard — firing the trigger twice at the identical fake-clock instant calls .add() TWICE with the SAME jobId (dedup, if any, must happen downstream in real BullMQ)",
    async (cfg) => {
      await scheduler[cfg.fn]();
      const { callback } = lastRegistration();

      await Promise.all([callback(), callback()]);

      expect(queueMocks[cfg.queueKey].add).toHaveBeenCalledTimes(2);
      const [firstCallJobId] = queueMocks[cfg.queueKey].add.mock.calls[0]!;
      const [secondCallJobId] = queueMocks[cfg.queueKey].add.mock.calls[1]!;
      expect(firstCallJobId).toBe(cfg.jobId);
      expect(secondCallJobId).toBe(cfg.jobId);
    },
  );

  // -----------------------------------------------------------------------
  // Group B: fan out over GSC properties (skips properties with no connection).
  // -----------------------------------------------------------------------
  describe("scheduleDailyPageDiscovery", () => {
    it("registers '0 2 * * *', queues one job per connected property with the exact payload/opts/jobId, skips disconnected properties, and records scheduled -> per-property queued -> completed audit rows", async () => {
      const user = await makeUser({
        id: "test-user-cron-pd",
        email: "cron-pd@example.com",
      });
      const connectedProject = await makeProject({
        userId: user.id,
        cuid: "test-cron-pd-connected",
      });
      const disconnectedProject = await makeProject({
        userId: user.id,
        cuid: "test-cron-pd-disconnected",
      });
      const connected = await makeGscProperty({
        projectId: connectedProject.id,
        userId: user.id,
        propertyUrl: "sc-domain:connected.example.com",
      });
      const disconnected = await makeGscProperty({
        projectId: disconnectedProject.id,
        propertyUrl: "sc-domain:disconnected.example.com",
        // no userId -> factory creates the property without a gsc_connections row
      });

      await scheduler.scheduleDailyPageDiscovery();
      const { pattern, callback } = lastRegistration();
      expect(pattern).toBe("0 2 * * *");

      await callback();

      expect(queueMocks.pageDiscovery.add).toHaveBeenCalledTimes(1);
      expect(queueMocks.pageDiscovery.add).toHaveBeenCalledWith(
        `page-discovery-cron-${connected.id}-${NOW_MS}`,
        {
          projectGscPropertyId: connected.id,
          discoverySources: ["gsc", "sitemap"],
          triggeredBy: "daily-cron",
        },
      );
      expect(queueMocks.pageDiscovery.add).not.toHaveBeenCalledWith(
        expect.stringContaining(`-${disconnected.id}-`),
        expect.anything(),
      );

      const rows = await auditRowsFor("daily-page-discovery");
      expect(rows).toHaveLength(2); // scheduled + completed
      expect(rows[1]).toEqual(
        expect.objectContaining({
          status: "success",
          summary: { properties: 2, queued: 1, skipped: 1, failed: 0 },
        }),
      );

      const queuedRows = await auditRowsFor("page-discovery");
      expect(queuedRows).toEqual([
        expect.objectContaining({
          eventType: "queued",
          queueName: "page-discovery",
          status: "pending",
          projectGscPropertyId: connected.id,
        }),
      ]);
    });

    it("a per-property enqueue failure is counted in summary.failed, gets its own failure row, and flips the run to status failure; the other property still gets queued", async () => {
      const user = await makeUser({
        id: "test-user-cron-pd-err",
        email: "cron-pd-err@example.com",
      });
      const projectA = await makeProject({
        userId: user.id,
        cuid: "test-cron-pd-err-a",
      });
      const projectB = await makeProject({
        userId: user.id,
        cuid: "test-cron-pd-err-b",
      });
      const propA = await makeGscProperty({
        projectId: projectA.id,
        userId: user.id,
        propertyUrl: "sc-domain:err-a.example.com",
      });
      const propB = await makeGscProperty({
        projectId: projectB.id,
        userId: user.id,
        propertyUrl: "sc-domain:err-b.example.com",
      });
      queueMocks.pageDiscovery.add.mockRejectedValueOnce(
        new Error("redis down"),
      );

      await scheduler.scheduleDailyPageDiscovery();
      const { callback } = lastRegistration();
      await expect(callback()).resolves.toBeUndefined();

      const rows = await auditRowsFor("daily-page-discovery");
      // Re-recorded: the failed property used to be accounted for in NEITHER
      // queued NOR skipped, and the run still reported success — 1 of 2
      // properties silently stopped being discovered. It now has its own
      // counter, and a run with any failure is not a success.
      expect(rows[1]).toEqual(
        expect.objectContaining({
          status: "failure",
          summary: { properties: 2, queued: 1, skipped: 0, failed: 1 },
        }),
      );

      // Two rows under the item task name now, not one: the queued row for
      // the property that made it, and the failure row for the one that did
      // not. That second row is the trace the rejected add() used to leave
      // nowhere at all.
      const itemRows = await auditRowsFor("page-discovery");
      const queuedRows = itemRows.filter((r) => r.eventType === "queued");
      const failedRows = itemRows.filter((r) => r.eventType === "failed");
      expect(queuedRows).toHaveLength(1);
      expect(failedRows).toHaveLength(1);
      expect(failedRows[0]!.status).toBe("failure");
      expect(failedRows[0]!.errorMessage).toContain("redis down");

      // .add() is CALLED for both properties either way (mock.calls records
      // the call even though one of them rejects) — what distinguishes the
      // survivor is the "queued" audit row recordWorkerTaskEvent writes only
      // AFTER a successful add(). Exactly one of the two property ids made
      // it that far.
      expect(queueMocks.pageDiscovery.add).toHaveBeenCalledTimes(2);
      const queuedPropertyIds = queuedRows.map((r) => r.projectGscPropertyId);
      const survivingIds = [propA.id, propB.id].filter((id) =>
        queuedPropertyIds.includes(id),
      );
      expect(survivingIds).toHaveLength(1);
    });
  });

  describe("scheduleGscFreshnessProbe", () => {
    it("registers '0 */3 * * *' and queues with attempts:3/backoff 2000/priority:5 (stricter than the other queues), including projectId in the payload", async () => {
      const user = await makeUser({
        id: "test-user-cron-fp",
        email: "cron-fp@example.com",
      });
      const project = await makeProject({
        userId: user.id,
        cuid: "test-cron-fp-project",
      });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        propertyUrl: "sc-domain:fp.example.com",
      });

      await scheduler.scheduleGscFreshnessProbe();
      const { pattern, callback } = lastRegistration();
      expect(pattern).toBe("0 */3 * * *");

      await callback();

      expect(queueMocks.gscFreshnessProbe.add).toHaveBeenCalledWith(
        `gsc-freshness-probe-cron-${property.id}-${NOW_MS}`,
        {
          projectGscPropertyId: property.id,
          projectId: project.id,
          triggeredBy: "three-hour-cron",
        },
        // RE-RECORDED: policy moved to the queue; `priority` is the one
        // option this site genuinely overrides.
        { priority: 5 },
      );

      const rows = await auditRowsFor("gsc-freshness-probe");
      expect(rows.find((r) => r.eventType === "completed")).toEqual(
        expect.objectContaining({
          summary: { properties: 1, queued: 1, skipped: 0, failed: 0 },
        }),
      );
    });
  });

  // -----------------------------------------------------------------------
  // Group C: fan out over ALL projects (no connection concept — every
  // project is attempted, no "skipped" counter exists in these summaries).
  // -----------------------------------------------------------------------
  const PROJECT_FANOUT_SCHEDULES = [
    {
      fn: "scheduleWeeklyRenderingDetection" as const,
      cronExpr: "0 3 * * 0",
      topTaskName: "weekly-rendering-detection",
      itemTaskName: "rendering-detect",
      triggeredBy: "weekly-cron",
      queueKey: "renderingDetect" as const,
      jobIdPrefix: "rendering-detect-cron-",
    },
    {
      fn: "scheduleMonthlyCloudCwv" as const,
      cronExpr: "0 3 1 * *",
      topTaskName: "monthly-cloud-cwv",
      itemTaskName: "cwv-scheduled",
      triggeredBy: "monthly-cron",
      queueKey: "cwvScheduled" as const,
      jobIdPrefix: "cwv-scheduled-cron-",
    },
    {
      fn: "scheduleMonthlyT2Derivation" as const,
      cronExpr: "0 0 1 * *",
      topTaskName: "monthly-t2-derivation",
      itemTaskName: "t2-derive",
      triggeredBy: "monthly-cron",
      queueKey: "t2Derive" as const,
      jobIdPrefix: "t2-derive-cron-",
    },
  ];

  it.each(PROJECT_FANOUT_SCHEDULES)(
    "$fn: registers $cronExpr, queues one job per project with a pinned jobId + payload + opts, and records scheduled -> per-project queued -> completed (summary has NO skipped field)",
    async (cfg) => {
      const user = await makeUser({
        id: `test-user-${cfg.fn}`,
        email: `${cfg.fn}@example.com`,
      });
      const projectA = await makeProject({
        userId: user.id,
        cuid: `test-${cfg.fn}-a`,
      });
      const projectB = await makeProject({
        userId: user.id,
        cuid: `test-${cfg.fn}-b`,
      });

      await scheduler[cfg.fn]();
      const { pattern, callback } = lastRegistration();
      expect(pattern).toBe(cfg.cronExpr);

      await callback();

      expect(queueMocks[cfg.queueKey].add).toHaveBeenCalledTimes(2);
      for (const project of [projectA, projectB]) {
        expect(queueMocks[cfg.queueKey].add).toHaveBeenCalledWith(
          `${cfg.jobIdPrefix}${project.id}-${NOW_MS}`,
          { projectId: project.id, triggeredBy: cfg.triggeredBy },
        );
      }

      const topRows = await auditRowsFor(cfg.topTaskName);
      expect(topRows[1]).toEqual(
        expect.objectContaining({
          summary: { projects: 2, queued: 2, failed: 0 },
        }),
      );
      const itemRows = await auditRowsFor(cfg.itemTaskName);
      expect(itemRows).toHaveLength(2);
      expect(itemRows[0]).toEqual(
        expect.objectContaining({
          eventType: "queued",
          queueName: cfg.itemTaskName,
          status: "pending",
        }),
      );
    },
  );

  it.each(PROJECT_FANOUT_SCHEDULES)(
    "$fn: a per-project enqueue failure is counted in summary.failed, gets its own failure row, and flips the run to status failure",
    async (cfg) => {
      const user = await makeUser({
        id: `test-user-${cfg.fn}-err`,
        email: `${cfg.fn}-err@example.com`,
      });
      await makeProject({ userId: user.id, cuid: `test-${cfg.fn}-err-a` });
      await makeProject({ userId: user.id, cuid: `test-${cfg.fn}-err-b` });
      queueMocks[cfg.queueKey].add.mockRejectedValueOnce(
        new Error("enqueue failed"),
      );

      await scheduler[cfg.fn]();
      const { callback } = lastRegistration();
      await expect(callback()).resolves.toBeUndefined();

      const topRows = await auditRowsFor(cfg.topTaskName);
      expect(topRows[1]).toEqual(
        expect.objectContaining({
          status: "failure",
          summary: { projects: 2, queued: 1, failed: 1 },
        }),
      );
      // Re-recorded: the lost project used to leave no trace — the summary
      // undercounted (queued:1 of 2) and the run still said success.
      const allRows = await db.select().from(workerTaskEvents);
      expect(
        allRows.filter(
          (r) => r.status === "failure" && r.eventType === "failed",
        ),
      ).toHaveLength(1);
    },
  );

  // -----------------------------------------------------------------------
  // Schedule-setup-level error handling: asymmetry between the four
  // "single-job" schedulers (no try/catch around `new Cron(...)`) and the
  // five "fan-out" schedulers (outer try/catch that console.errors + rethrows).
  // Net externally-observable behaviour (the promise rejects either way) is
  // the SAME; the only difference is whether it is logged first.
  // -----------------------------------------------------------------------
  it("scheduleDailySerpTracking (no outer try/catch): a Cron() setup failure propagates WITHOUT being logged", async () => {
    const logs = captureLogs();
    cronState.throwOnce = true;

    try {
      await expect(scheduler.scheduleDailySerpTracking()).rejects.toThrow(
        "croner setup failed",
      );
      expect(logs.at("error")).toHaveLength(0);
    } finally {
      logs.restore();
    }
  });

  it("scheduleDailyPageDiscovery (has an outer try/catch): a Cron() setup failure is logged THEN rethrown unchanged", async () => {
    const logs = captureLogs();
    cronState.throwOnce = true;

    try {
      await expect(scheduler.scheduleDailyPageDiscovery()).rejects.toThrow(
        "croner setup failed",
      );
      // The bracketed "[Cron]" prefix and the task name used to be prose in
      // the message; they are bindings now, which is what makes one run's
      // lines selectable.
      expect(logs.at("error")).toMatchObject([
        {
          component: "cron",
          taskName: "daily-page-discovery",
          msg: "failed to register cron schedule",
          err: { message: "croner setup failed" },
        },
      ]);
    } finally {
      logs.restore();
    }
  });

  // -----------------------------------------------------------------------
  // stopCronJob
  // -----------------------------------------------------------------------
  describe("stopCronJob", () => {
    it("calls cron.stop() and logs success", () => {
      const logs = captureLogs();
      try {
        const stop = vi.fn();
        scheduler.stopCronJob({ stop } as never);
        expect(stop).toHaveBeenCalledTimes(1);
        // Demoted from log to debug: stopping a cron job during shutdown is a
        // breadcrumb, not an event anyone acts on.
        expect(logs.at("debug")).toMatchObject([
          { component: "cron", msg: "cron job stopped" },
        ]);
      } finally {
        logs.restore();
      }
    });

    it("swallows a throwing cron.stop() — logs the error and does not rethrow", () => {
      const logs = captureLogs();
      try {
        const stop = vi.fn(() => {
          throw new Error("stop failed");
        });
        expect(() => scheduler.stopCronJob({ stop } as never)).not.toThrow();
        expect(logs.at("error")).toMatchObject([
          {
            component: "cron",
            msg: "failed to stop cron job",
            err: { message: "stop failed" },
          },
        ]);
      } finally {
        logs.restore();
      }
    });
  });
});
