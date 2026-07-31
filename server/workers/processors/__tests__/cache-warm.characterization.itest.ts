import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { UnrecoverableError } from "bullmq";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  pageSnapshots,
  projectSnapshots,
  querySnapshots,
  syncEvents,
} from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { makeProject, makeUser } from "#server/test/factories";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of
 * processCacheWarm (server/workers/processors/cache-warm.ts) before it is
 * rewired onto the service layer. Do not "fix" anything found here; a bug
 * pinned as-is is reported separately for a sanctioned re-record.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why
 * ---------------------------------------------------------------------
 * 1. "ioredis" — module-wide shared mock (`redisMocks`: `mset`, `expire`,
 *    `publish`, all `vi.fn()`). This is the ONLY external I/O boundary the
 *    processor touches directly (`const redis = new Redis(...)`, constructed
 *    at module load, NOT lazily — the mock must be in place before the
 *    module is imported, which `vi.mock` hoisting guarantees). The mock
 *    constructor always returns the same object, so `#server/services/events/project-events`
 *    (`publishProjectEvent`, imported by cache-warm.ts and NOT mocked)
 *    resolves its own `new Redis()` against this identical object too —
 *    `redisMocks.publish` proves the pub/sub side of every progress event.
 *
 * Nothing else is mocked: `db`, `#server/db/schema.postgres`, and
 * `#server/services/events/project-events` (whose `recordProjectSyncEvent` writes real
 * `sync_events` rows) all run for real against the seeded test database,
 * which is what lets these tests assert on persisted rows and exact Redis
 * client-call args instead of a mock's internal state.
 *
 * cache-warm.test.ts (pre-existing, untouched) already covers the same
 * surface with a fully mocked `db` and hand-rolled column/query-chain
 * assertions; this suite is complementary — it exercises the REAL Drizzle
 * queries (including the hypertable date-key logic) against real Postgres.
 *
 * ---------------------------------------------------------------------
 * Clock
 * ---------------------------------------------------------------------
 * `vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] })`, TZ=UTC (project
 * default). `getTopQueries`/`getTopPages` derive "today" from `new Date()`
 * truncated with `setHours(0,0,0,0)` and formatted via
 * `date.getFullYear()/getMonth()/getDate()` — LOCAL calendar methods, not
 * UTC ones. Under TZ=UTC this is indistinguishable from a UTC computation;
 * on a host with a different TZ it would not be. NOTE (pinned split, same
 * shape as every sibling suite): `sync_events.created_at` here is NOT a
 * Postgres DEFAULT — `publishProjectEvent` -> `recordProjectSyncEvent`
 * explicitly sets `createdAt: new Date(event.timestamp)`, and cache-warm.ts
 * builds `event.timestamp` from `new Date().toISOString()` at call time, so
 * under fake timers `sync_events.created_at` DOES equal the pinned clock —
 * the opposite of the cwv-on-discovery/cron-scheduler suites, where an
 * un-set DEFAULT now() column does NOT follow the fake clock. One test below
 * asserts this directly.
 *
 * ---------------------------------------------------------------------
 * Unbounded read (task brief: "any unbounded read")
 * ---------------------------------------------------------------------
 * `project_snapshots`, `query_snapshots` and `page_snapshots` are
 * TimescaleDB hypertables partitioned on `valid_for_date` in 30-day chunks
 * (server/db/migrations/postgres/0006_yielding_lilith.sql). `getTopQueries`
 * and `getTopPages` filter `validForDate = <today>` — bounded to a single
 * chunk. `getProjectSnapshots` (used for the `projects:{id}:snapshots`
 * cache key) does NOT filter on `validForDate` at all: it orders
 * `desc(validForDate), desc(calculatedAt)` with `limit(1)` and no date
 * predicate whatsoever, so the planner has no chunk-exclusion bound to work
 * with and must consider every chunk for that project_id to find the max.
 * This is the same shape as the unbounded-scan bug a sibling suite pinned
 * in another processor when a date argument was omitted — here there is no
 * date argument to omit; the query never had one. Flagged in the report;
 * a test below seeds snapshots on two far-apart dates and pins that the
 * query still returns the correct latest row (functionally correct, but the
 * absence of any date bound is the OOM-risk shape itself).
 */

const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");
const TODAY = "2026-07-15";

const redisMocks = vi.hoisted(() => ({
  mset: vi.fn(async () => "OK"),
  expire: vi.fn(async () => 1),
  publish: vi.fn(async () => 1),
}));

vi.mock("ioredis", () => ({
  // A `function`, not an arrow: production code calls `new Redis(...)`, and
  // vitest 4 invokes the mock implementation with `new` directly. Arrow
  // functions have no [[Construct]], so an arrow throws "is not a constructor".
  Redis: vi.fn(function () {
    return redisMocks;
  }),
}));

const { processCacheWarm } = await import("../cache-warm");

async function seedProjectSnapshot(
  projectId: number,
  overrides: {
    validForDate?: string;
    calculatedAt?: Date;
    metrics?: unknown;
  } = {},
) {
  await db.insert(projectSnapshots).values({
    projectId,
    validForDate: overrides.validForDate ?? TODAY,
    calculatedAt: overrides.calculatedAt ?? FIXED_NOW,
    metrics: overrides.metrics ?? { clicks: 100, impressions: 500 },
  });
}

async function seedQuerySnapshot(
  projectId: number,
  overrides: { query?: string; validForDate?: string; clicks?: number } = {},
) {
  await db.insert(querySnapshots).values({
    projectId,
    query: overrides.query ?? "rankheld",
    validForDate: overrides.validForDate ?? TODAY,
    calculatedAt: FIXED_NOW,
    clicks: overrides.clicks ?? 42,
    impressions: 1000,
    ctr: 0.042,
    position: 3.2,
  });
}

async function seedPageSnapshot(
  projectId: number,
  overrides: { validForDate?: string; clicks?: number } = {},
) {
  await db.insert(pageSnapshots).values({
    projectId,
    validForDate: overrides.validForDate ?? TODAY,
    calculatedAt: FIXED_NOW,
    clicks: overrides.clicks ?? 17,
    impressions: 400,
    ctr: 0.0425,
    position: 5.1,
  });
}

async function seedProject() {
  const user = await makeUser({});
  const project = await makeProject({ userId: user.id });
  return project;
}

async function syncEventRowsFor(projectId: number) {
  return db
    .select()
    .from(syncEvents)
    .where(eq(syncEvents.projectId, projectId))
    .orderBy(syncEvents.id);
}

describeIntegration("processCacheWarm characterization", () => {
  beforeEach(async () => {
    await truncateAll();
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    redisMocks.mset.mockReset().mockResolvedValue("OK");
    redisMocks.expire.mockReset().mockResolvedValue(1);
    redisMocks.publish.mockReset().mockResolvedValue(1);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await truncateAll();
  });

  // -----------------------------------------------------------------------
  // Happy path: all three cache keys present
  // -----------------------------------------------------------------------
  it("happy path: writes all three cache keys via one MSET, sets TTL=86400 on each, publishes+persists 3 progress events, returns cacheEntriesCount:3", async () => {
    const project = await seedProject();
    await seedProjectSnapshot(project.id);
    await seedQuerySnapshot(project.id);
    await seedPageSnapshot(project.id);

    const result = await processCacheWarm({ data: { projectId: project.id } });

    expect(result).toEqual({
      status: "success",
      projectId: project.id,
      cacheEntriesCount: 3,
      ttlSeconds: 86400,
    });

    expect(redisMocks.mset).toHaveBeenCalledTimes(1);
    const msetArgs = redisMocks.mset.mock.calls[0]!;
    expect(msetArgs[0]).toBe(`projects:${project.id}:snapshots`);
    expect(msetArgs[2]).toBe(`projects:${project.id}:queries`);
    expect(msetArgs[4]).toBe(`projects:${project.id}:pages`);
    expect(JSON.parse(msetArgs[1] as string)).toEqual([
      expect.objectContaining({ projectId: project.id, validForDate: TODAY }),
    ]);
    expect(JSON.parse(msetArgs[3] as string)).toEqual([
      expect.objectContaining({
        projectId: project.id,
        query: "rankheld",
        clicks: 42,
      }),
    ]);
    expect(JSON.parse(msetArgs[5] as string)).toEqual([
      expect.objectContaining({ projectId: project.id, clicks: 17 }),
    ]);

    expect(redisMocks.expire).toHaveBeenCalledTimes(3);
    for (const call of redisMocks.expire.mock.calls) {
      expect(call[1]).toBe(86400); // exact TTL, both edges of "24 hours"
    }
    expect(redisMocks.expire.mock.calls.map((c) => c[0])).toEqual([
      `projects:${project.id}:snapshots`,
      `projects:${project.id}:queries`,
      `projects:${project.id}:pages`,
    ]);

    expect(redisMocks.publish).toHaveBeenCalledTimes(3);
    const rows = await syncEventRowsFor(project.id);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.title)).toEqual([
      "cache-warm-snapshots",
      "cache-warm-queries",
      "cache-warm-complete",
    ]);
    expect(rows.map((r) => r.detail)).toEqual(["30 %", "65 %", "100 %"]);
  });

  // -----------------------------------------------------------------------
  // Clock: sync_events.created_at DOES follow the fake clock here
  // -----------------------------------------------------------------------
  it("clock: sync_events.created_at is explicitly set from the (faked) event timestamp, NOT a DB DEFAULT now() — it equals FIXED_NOW exactly", async () => {
    const project = await seedProject();
    await seedProjectSnapshot(project.id);

    await processCacheWarm({ data: { projectId: project.id } });

    const rows = await syncEventRowsFor(project.id);
    for (const row of rows) {
      expect((row.createdAt as unknown as Date).getTime()).toBe(
        FIXED_NOW.getTime(),
      );
    }
  });

  // -----------------------------------------------------------------------
  // Pattern A: partial/absent data has no bucket of its own
  // -----------------------------------------------------------------------
  describe("partial and empty data (Pattern A: no accounting of what was NOT cached)", () => {
    it("only project snapshot exists (no query/page rows for today): 1 key written, MSET called with exactly 2 args, cacheEntriesCount:1 — status is still 'success' with no signal of which keys were skipped or why", async () => {
      const project = await seedProject();
      await seedProjectSnapshot(project.id);
      // query/page snapshots deliberately NOT seeded for today.

      const result = await processCacheWarm({
        data: { projectId: project.id },
      });

      expect(result).toEqual({
        status: "success",
        projectId: project.id,
        cacheEntriesCount: 1,
        ttlSeconds: 86400,
      });
      expect(redisMocks.mset).toHaveBeenCalledTimes(1);
      expect(redisMocks.mset.mock.calls[0]).toHaveLength(2);
      expect(redisMocks.mset.mock.calls[0]![0]).toBe(
        `projects:${project.id}:snapshots`,
      );
      expect(redisMocks.expire).toHaveBeenCalledTimes(1);
      // Still 3 progress events fire regardless of how much data was found.
      expect(redisMocks.publish).toHaveBeenCalledTimes(3);
    });

    it("no snapshots at all: MSET and EXPIRE are never called (the empty-cacheKeys guard skips the whole redis-write step), cacheEntriesCount:0, status still 'success'", async () => {
      const project = await seedProject();

      const result = await processCacheWarm({
        data: { projectId: project.id },
      });

      expect(result).toEqual({
        status: "success",
        projectId: project.id,
        cacheEntriesCount: 0,
        ttlSeconds: 86400,
      });
      expect(redisMocks.mset).not.toHaveBeenCalled();
      expect(redisMocks.expire).not.toHaveBeenCalled();
      // Progress events are unconditional — they still fire on zero data.
      expect(redisMocks.publish).toHaveBeenCalledTimes(3);
      const rows = await syncEventRowsFor(project.id);
      expect(rows).toHaveLength(3);
    });

    it("a query/page snapshot exists but for a DIFFERENT date than today: also treated as absent, not as stale — the exact-date filter has no tolerance", async () => {
      const project = await seedProject();
      await seedProjectSnapshot(project.id);
      await seedQuerySnapshot(project.id, { validForDate: "2026-07-14" }); // yesterday

      const result = await processCacheWarm({
        data: { projectId: project.id },
      });

      expect(result.cacheEntriesCount).toBe(1); // only the snapshots key
      expect(redisMocks.mset.mock.calls[0]).toHaveLength(2);
    });
  });

  // -----------------------------------------------------------------------
  // Project not found
  // -----------------------------------------------------------------------
  // RE-RECORDED (spec 3.1). A deleted project never comes back, so the three
  // retries this pinned were guaranteed to fail identically. It now
  // dead-letters via `missingRow` (server/workers/lib/job-failures.ts); the
  // message is unchanged and `UnrecoverableError extends Error`, so only the
  // retry behaviour moved. Everything else this test asserts -- no redis
  // calls, no sync_events rows -- is unchanged and still the point.
  it("project not found: UnrecoverableError thrown, no redis calls, no sync_events rows", async () => {
    const nonExistentProjectId = 987_654_321;

    await expect(
      processCacheWarm({ data: { projectId: nonExistentProjectId } }),
    ).rejects.toThrow(`Project ${nonExistentProjectId} not found`);

    try {
      await processCacheWarm({ data: { projectId: nonExistentProjectId } });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
      expect(err).toBeInstanceOf(UnrecoverableError);
    }

    expect(redisMocks.mset).not.toHaveBeenCalled();
    expect(redisMocks.expire).not.toHaveBeenCalled();
    expect(redisMocks.publish).not.toHaveBeenCalled();
    const rows = await syncEventRowsFor(nonExistentProjectId);
    expect(rows).toHaveLength(0);
  });

  // -----------------------------------------------------------------------
  // Mid-run failure: does the rest continue? is the failure counted?
  // -----------------------------------------------------------------------
  describe("mid-run failure", () => {
    it("(pinned as-is) MSET rejecting: the first two progress events already persisted+published survive the eventual throw; NO 'cache-warm-complete' event exists; the whole job is rethrown uncaught and unclassified", async () => {
      const project = await seedProject();
      await seedProjectSnapshot(project.id);
      await seedQuerySnapshot(project.id);
      await seedPageSnapshot(project.id);
      redisMocks.mset.mockRejectedValueOnce(
        new Error("redis connection reset"),
      );

      await expect(
        processCacheWarm({ data: { projectId: project.id } }),
      ).rejects.toThrow("redis connection reset");

      expect(redisMocks.mset).toHaveBeenCalledTimes(1);
      expect(redisMocks.expire).not.toHaveBeenCalled(); // never reached
      expect(redisMocks.publish).toHaveBeenCalledTimes(2); // 30% and 65% only
      const rows = await syncEventRowsFor(project.id);
      expect(rows.map((r) => r.title)).toEqual([
        "cache-warm-snapshots",
        "cache-warm-queries",
      ]);
    });

    it("(pinned as-is) EXPIRE rejecting on the SECOND key: MSET has ALREADY written all three key/value pairs to redis before the throw — the cache is left populated but only the first key got a TTL; the third (unreached) key never gets one either", async () => {
      const project = await seedProject();
      await seedProjectSnapshot(project.id);
      await seedQuerySnapshot(project.id);
      await seedPageSnapshot(project.id);
      redisMocks.expire
        .mockResolvedValueOnce(1)
        .mockRejectedValueOnce(new Error("redis timeout"));

      await expect(
        processCacheWarm({ data: { projectId: project.id } }),
      ).rejects.toThrow("redis timeout");

      // The full 6-arg MSET call happened before any expire() call — all
      // three values are already in redis, TTL-less, at the moment of throw.
      expect(redisMocks.mset).toHaveBeenCalledTimes(1);
      expect(redisMocks.mset.mock.calls[0]).toHaveLength(6);
      // Only the first key's expire() was attempted before the second one
      // rejected; the loop stops there — the third key's expire() call
      // never happens even though its value is already sitting in redis.
      expect(redisMocks.expire).toHaveBeenCalledTimes(2);
      expect(redisMocks.publish).toHaveBeenCalledTimes(2); // never reaches the 100% event
      const rows = await syncEventRowsFor(project.id);
      expect(rows).toHaveLength(2);
    });

    it("all reads happen before any write: a redis failure after all three DB reads succeeded still discards every read — nothing partial ever reaches redis", async () => {
      const project = await seedProject();
      await seedProjectSnapshot(project.id);
      await seedQuerySnapshot(project.id);
      await seedPageSnapshot(project.id);
      redisMocks.mset.mockRejectedValueOnce(new Error("ECONNREFUSED"));

      await expect(
        processCacheWarm({ data: { projectId: project.id } }),
      ).rejects.toThrow("ECONNREFUSED");

      // All three Postgres reads succeeded (proven by the two progress
      // events that fire between reads 1/2 and reads 2/3), yet redis ends
      // up with nothing written at all — the single batched MSET call is
      // all-or-nothing from redis's point of view.
      const rows = await syncEventRowsFor(project.id);
      expect(rows.map((r) => r.title)).toEqual([
        "cache-warm-snapshots",
        "cache-warm-queries",
      ]);
    });
  });

  // -----------------------------------------------------------------------
  // Idempotency
  // -----------------------------------------------------------------------
  it("idempotency: running twice with unchanged data writes the SAME redis key/value pairs both times (idempotent cache overwrite), but APPENDS 6 sync_events rows total — the audit trail is NOT idempotent", async () => {
    const project = await seedProject();
    await seedProjectSnapshot(project.id);
    await seedQuerySnapshot(project.id);
    await seedPageSnapshot(project.id);

    await processCacheWarm({ data: { projectId: project.id } });
    await processCacheWarm({ data: { projectId: project.id } });

    expect(redisMocks.mset).toHaveBeenCalledTimes(2);
    expect(redisMocks.mset.mock.calls[0]).toEqual(
      redisMocks.mset.mock.calls[1],
    );

    const rows = await syncEventRowsFor(project.id);
    expect(rows).toHaveLength(6);
  });

  // -----------------------------------------------------------------------
  // Unbounded read: getProjectSnapshots has no validForDate predicate at all
  // -----------------------------------------------------------------------
  it("RE-RECORDED: latestProjectSnapshot is now bounded to a 90-day lookback, so the planner can exclude chunks — with snapshots on two far-apart dates it still returns only the latest", async () => {
    const project = await seedProject();
    await seedProjectSnapshot(project.id, {
      validForDate: "2025-01-01",
      calculatedAt: new Date("2025-01-01T00:00:00.000Z"),
      metrics: { clicks: 1, impressions: 1 },
    });
    await seedProjectSnapshot(project.id, {
      validForDate: TODAY,
      calculatedAt: FIXED_NOW,
      metrics: { clicks: 999, impressions: 9999 },
    });

    const result = await processCacheWarm({ data: { projectId: project.id } });

    expect(result.cacheEntriesCount).toBe(1);
    const cachedSnapshots = JSON.parse(
      redisMocks.mset.mock.calls[0]![1] as string,
    );
    expect(cachedSnapshots).toHaveLength(1);
    expect(cachedSnapshots[0].metrics).toEqual({
      clicks: 999,
      impressions: 9999,
    });
  });
});
