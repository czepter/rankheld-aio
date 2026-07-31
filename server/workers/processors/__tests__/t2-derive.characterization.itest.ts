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
  gscDaily,
  pageSnapshots,
  projectSnapshots,
  querySnapshots,
  queryVolatilities,
  syncEvents,
} from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import {
  makeCwvRun,
  makeDaily,
  makeDailyPage,
  makeDailyQuery,
  makeGscProperty,
  makePage,
  makeProject,
  makeUnassignedKeywordDaily,
  makeUser,
} from "#server/test/factories";
import { UNASSIGNED_KEYWORD_QUERY } from "~~/shared/utils/project-unassigned-keyword";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of
 * processT2Derive before it is rewired onto the service layer. Do not "fix"
 * anything found here; a bug pinned as-is is reported separately for a
 * sanctioned re-record.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why
 * ---------------------------------------------------------------------
 * This processor makes NO network calls. The only two collaborators that
 * need stubbing are both process-wide side effects that would otherwise
 * either hang (no real Redis) or leave stray BullMQ state behind:
 *
 * 1. "ioredis" — module-wide shared mock (`redisMocks`: `publish` is the
 *    only method this processor's dependency graph actually exercises).
 *    `#server/services/events/project-events` (`publishProjectEvent`, real, NOT mocked)
 *    constructs its own `new Redis()` at module load, and the mock
 *    constructor always returns this same object, so `redisMocks.publish`
 *    proves the pub/sub side of every one of the processor's 5 progress
 *    events. `#server/services/events/project-events` itself is deliberately NOT mocked — its
 *    write to `sync_events` runs for real against the test database, which
 *    is what lets these tests assert on persisted rows instead of a mock's
 *    call args.
 *
 * 2. "../../queues" — `queues.cacheWarm.add` is a `vi.fn()`. A real BullMQ
 *    `Queue` needs a working Redis connection with the full ioredis surface
 *    (duplicate(), etc.); the "ioredis" mock above does not provide that, so
 *    a real Queue would hang/throw if exercised through it. Mocking the
 *    queues module directly (same approach as the gsc-incremental
 *    characterization suite) avoids that and lets the test assert on the
 *    job name/payload the processor actually enqueues.
 *
 * Nothing else is mocked: `db`, `#server/db/schema`, and every aggregation
 * helper in t2-derive.ts run for real against the test database.
 *
 * Clock: `vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] })`. TZ=UTC.
 * `beforeDate` is `new Date()` with `.setHours(0,0,0,0)` — under the pinned
 * clock and TZ=UTC this is exactly midnight UTC of "today"
 * (2026-07-15T00:00:00.000Z). Every date-only window in this processor is
 * derived from that instant with plain `Date#setDate` arithmetic. But
 * `project_snapshots`/`query_snapshots`/`page_snapshots`/
 * `query_volatilities`.`calculatedAt` are all Postgres `DEFAULT now()`
 * columns the processor's inserts never override — see the "clock" describe
 * block below, which pins that split explicitly, exactly like the
 * page-status-check suite's `capturedAt` finding.
 */

const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");
// beforeDate = FIXED_NOW with setHours(0,0,0,0) => 2026-07-15T00:00:00.000Z.
// validForDate = "2026-07-15". thirtyDaysAgo (date-only) = "2026-06-15".
const VALID_FOR_DATE = "2026-07-15";
const THIRTY_DAYS_AGO_DATE = "2026-06-15";

const redisMocks = vi.hoisted(() => ({
  publish: vi.fn(async () => 1),
}));

const cacheWarmAddMock = vi.hoisted(() => vi.fn(async () => ({ id: "job-1" })));

vi.mock("ioredis", () => ({
  // A `function`, not an arrow: production code calls `new Redis(...)`, and
  // vitest 4 invokes the mock implementation with `new` directly. Arrow
  // functions have no [[Construct]], so an arrow throws "is not a constructor".
  Redis: vi.fn(function () {
    return redisMocks;
  }),
}));

vi.mock("../../queues", () => ({
  queues: {
    cacheWarm: { add: cacheWarmAddMock },
  },
}));

const { processT2Derive } = await import("../t2-derive");

describeIntegration("processT2Derive", () => {
  const testUserId = "test-user-t2-derive";
  let projectId: number;

  beforeEach(async () => {
    await truncateAll();
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    redisMocks.publish.mockClear();
    cacheWarmAddMock.mockClear();

    const user = await makeUser({
      id: testUserId,
      email: "t2-derive@example.com",
    });
    const project = await makeProject({
      userId: user.id,
      cuid: "test-t2-derive-project",
    });
    projectId = project.id;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await truncateAll();
  });

  // -------------------------------------------------------------------
  // Rows written + job state + events: happy path
  // -------------------------------------------------------------------

  it("writes project_snapshots/query_snapshots/page_snapshots/query_volatilities, enqueues cache-warm, emits 5 progress events, and returns a success summary", async () => {
    const property = await makeGscProperty({ projectId });
    const page = await makePage({ projectId, url: "https://example.com" });

    await makeDaily({
      propertyId: property.id,
      date: "2026-07-01",
      clicks: 100,
      impressions: 1000,
      ctr: 0.1,
      position: 5,
    });
    await makeDailyQuery({
      propertyId: property.id,
      date: "2026-07-01",
      query: "alpha",
      clicks: 50,
      impressions: 500,
      ctr: 0.1,
      position: 3,
    });
    await makeDailyQuery({
      propertyId: property.id,
      date: "2026-07-01",
      query: "beta",
      clicks: 30,
      impressions: 300,
      ctr: 0.1,
      position: 4,
    });
    await makeDailyPage({
      propertyId: property.id,
      date: "2026-07-01",
      pageUrl: "https://example.com/a",
      clicks: 50,
      impressions: 500,
      ctr: 0.1,
      position: 3,
    });
    await makeDailyPage({
      propertyId: property.id,
      date: "2026-07-01",
      pageUrl: "https://example.com/b",
      clicks: 30,
      impressions: 300,
      ctr: 0.1,
      position: 4,
    });
    await makeCwvRun({
      pageId: page.id,
      projectId,
      capturedAt: new Date("2026-07-01T00:00:00.000Z"),
      performanceScore: 90,
    });

    const result = await processT2Derive({ data: { projectId } });

    expect(result).toEqual({
      status: "success",
      projectId,
      projectSnapshotProjectId: projectId,
      querySnapshotsCount: 2,
      pageSnapshotsCount: 2,
      queryVolatilitiesCount: 2,
    });

    // --- project_snapshots ---
    const projSnap = await db
      .select()
      .from(projectSnapshots)
      .where(eq(projectSnapshots.projectId, projectId));
    expect(projSnap).toHaveLength(1);
    expect(projSnap[0]!.validForDate).toBe(VALID_FOR_DATE);
    const metrics = projSnap[0]!.metrics as Record<string, number>;
    expect(metrics.clicks).toBe(100);
    expect(metrics.impressions).toBe(1000);
    expect(metrics.ctr).toBeCloseTo(0.1, 5);
    expect(metrics.performance_score).toBe(90);
    const vs30dAgo = projSnap[0]!.vs30dAgo as Record<string, unknown>;
    expect(vs30dAgo.delta_clicks).toBe(100);
    expect(vs30dAgo.delta_ctr as number).toBeCloseTo(0.1, 5);
    expect(vs30dAgo.change_percent).toBe(0);
    // RE-RECORDED 2026-07-28: with zero CWV rows in the prior window,
    // delta_performance is now omitted, which is what the guard always
    // intended. It previously came out equal to the current ctr because
    // Drizzle skips a .mapWith() mapper on NULL, so the value arrived as
    // `null`, passed the `!== undefined` check, and coerced to 0.
    expect(vs30dAgo.delta_performance).toBeUndefined();

    // --- query_snapshots: top queries by clicks, both within limit=10 ---
    const querySnaps = await db
      .select()
      .from(querySnapshots)
      .where(eq(querySnapshots.projectId, projectId));
    expect(querySnaps.map((r) => r.query).sort()).toEqual(["alpha", "beta"]);
    expect(querySnaps.find((r) => r.query === "alpha")).toEqual(
      expect.objectContaining({ clicks: 50, impressions: 500 }),
    );

    // --- page_snapshots: pageId is ALWAYS null, never derived from `pages` ---
    const pageSnaps = await db
      .select()
      .from(pageSnapshots)
      .where(eq(pageSnapshots.projectId, projectId));
    expect(pageSnaps).toHaveLength(2);
    for (const row of pageSnaps) {
      expect(row.pageId).toBeNull();
    }

    // --- query_volatilities: 1 day of data per query -> no changes, zero variance ---
    const volatilities = await db
      .select()
      .from(queryVolatilities)
      .where(eq(queryVolatilities.projectId, projectId));
    expect(volatilities).toHaveLength(2);
    for (const row of volatilities) {
      expect(row.windowDays).toBe(30);
      expect(row.positionDelta).toBe(0);
      expect(row.clicksDelta).toBe(0);
      expect(row.impressionsDelta).toBe(0); // hardcoded 0 — never actually computed
      expect(row.volatilityScore).toBe(0);
    }

    // --- cache-warm job enqueued ---
    expect(cacheWarmAddMock).toHaveBeenCalledWith(`cache-warm-${projectId}`, {
      projectId,
      triggeredBy: "t2-derive",
    });

    // --- sync_events: exactly 5 "progress" events in a fixed order ---
    const events = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId))
      .orderBy(syncEvents.id);
    expect(events).toHaveLength(5);
    expect(events.every((e) => e.type === "progress")).toBe(true);
    expect(
      events.map((e) => (e.metadata as Record<string, unknown>).task),
    ).toEqual([
      "t2-derive-project-snapshots",
      "t2-derive-query-snapshots",
      "t2-derive-page-snapshots",
      "t2-derive-volatilities",
      "t2-derive-complete",
    ]);
    expect(
      events.map(
        (e) => (e.metadata as Record<string, unknown>).percent_complete,
      ),
    ).toEqual([20, 40, 60, 85, 100]);
    expect(redisMocks.publish).toHaveBeenCalledTimes(5);
  });

  // -------------------------------------------------------------------
  // Date-window boundaries
  // -------------------------------------------------------------------

  it("30-day aggregate window (date-only gte/lte): a row one day before the lower bound and one day after the upper bound are BOTH excluded; the exact boundary dates are BOTH included", async () => {
    const property = await makeGscProperty({ projectId });
    await makeDaily({
      propertyId: property.id,
      date: "2026-06-14",
      clicks: 1,
      impressions: 10,
      ctr: 0.1,
      position: 1,
    }); // excluded (1 day before lower bound)
    await makeDaily({
      propertyId: property.id,
      date: "2026-06-15",
      clicks: 10,
      impressions: 100,
      ctr: 0.1,
      position: 1,
    }); // included (== thirtyDaysAgo)
    await makeDaily({
      propertyId: property.id,
      date: "2026-07-15",
      clicks: 100,
      impressions: 1000,
      ctr: 0.1,
      position: 1,
    }); // included (== beforeDate)
    await makeDaily({
      propertyId: property.id,
      date: "2026-07-16",
      clicks: 1000,
      impressions: 10000,
      ctr: 0.1,
      position: 1,
    }); // excluded (1 day after upper bound)

    await processT2Derive({ data: { projectId } });

    const projSnap = await db
      .select()
      .from(projectSnapshots)
      .where(eq(projectSnapshots.projectId, projectId));
    const metrics = projSnap[0]!.metrics as Record<string, number>;
    expect(metrics.clicks).toBe(110); // 10 + 100, not 1 or 1000
  });

  it("CWV averages window (gte/lte on captured_at timestamps): 1ms outside either edge is excluded; the exact boundary instant on either edge is included", async () => {
    const page = await makePage({ projectId, url: "https://example.com/cwv" });
    await makeCwvRun({
      pageId: page.id,
      projectId,
      capturedAt: new Date("2026-06-14T23:59:59.999Z"),
      lcp: 1,
    }); // excluded
    await makeCwvRun({
      pageId: page.id,
      projectId,
      capturedAt: new Date("2026-06-15T00:00:00.000Z"),
      lcp: 2,
    }); // included (== thirtyDaysAgo)
    await makeCwvRun({
      pageId: page.id,
      projectId,
      capturedAt: new Date("2026-07-15T00:00:00.000Z"),
      lcp: 3,
    }); // included (== beforeDate)
    await makeCwvRun({
      pageId: page.id,
      projectId,
      capturedAt: new Date("2026-07-15T00:00:00.001Z"),
      lcp: 4,
    }); // excluded

    await processT2Derive({ data: { projectId } });

    const projSnap = await db
      .select()
      .from(projectSnapshots)
      .where(eq(projectSnapshots.projectId, projectId));
    const metrics = projSnap[0]!.metrics as Record<string, number>;
    expect(metrics.avg_lcp).toBeCloseTo(2.5, 5); // avg(2,3), not avg(1,2,3,4)
  });

  it("RE-RECORDED: the prior window's upper bound is now exclusive, so a row dated exactly 30 days ago counts only as current — a brand-new row reads as a real gain, not as 'no change'", async () => {
    const property = await makeGscProperty({ projectId });
    await makeDaily({
      propertyId: property.id,
      date: THIRTY_DAYS_AGO_DATE,
      clicks: 42,
      impressions: 420,
      ctr: 0.1,
      position: 1,
    });

    await processT2Derive({ data: { projectId } });

    const projSnap = await db
      .select()
      .from(projectSnapshots)
      .where(eq(projectSnapshots.projectId, projectId));
    const metrics = projSnap[0]!.metrics as Record<string, number>;
    const vs30dAgo = projSnap[0]!.vs30dAgo as Record<string, unknown>;
    // Previously this row was counted in BOTH aggregates (both windows were
    // inclusive at the shared boundary date), so the delta read as 0 — "no
    // change" — for data that had just appeared. The prior window is now
    // [60d, 30d) so the row counts once, as current.
    expect(metrics.clicks).toBe(42);
    expect(vs30dAgo.delta_clicks).toBe(42);
    // change_percent stays 0: it guards on prior totalClicks > 0, and there
    // genuinely is no prior data to compare against.
    expect(vs30dAgo.change_percent).toBe(0);
  });

  it("RE-RECORDED: deltaPerformance is a performance-vs-performance delta now, not a CTR fraction minus a 0-100 score", async () => {
    const property = await makeGscProperty({ projectId });
    // Current-window row (drives currentAggregates.ctr).
    await makeDaily({
      propertyId: property.id,
      date: "2026-07-01",
      clicks: 10,
      impressions: 50,
      ctr: 0.2,
      position: 1,
    });
    // Prior-window row, needed so the LEFT JOIN to cwv_runs has a base row.
    await makeDaily({
      propertyId: property.id,
      date: "2026-06-01",
      clicks: 5,
      impressions: 50,
      ctr: 0.1,
      position: 1,
    });
    const page = await makePage({ projectId, url: "https://example.com/perf" });
    await makeCwvRun({
      pageId: page.id,
      projectId,
      capturedAt: new Date("2026-06-01T00:00:00.000Z"),
      performanceScore: 80,
    });

    await processT2Derive({ data: { projectId } });

    const projSnap = await db
      .select()
      .from(projectSnapshots)
      .where(eq(projectSnapshots.projectId, projectId));
    const metrics = projSnap[0]!.metrics as Record<string, number>;
    const vs30dAgo = projSnap[0]!.vs30dAgo as Record<string, unknown>;
    expect(metrics.ctr).toBeCloseTo(0.2, 5);
    // The prior window has a CWV run scoring 80; the current window has none,
    // so there is no current score to compare and the field is omitted rather
    // than computed from the wrong unit. It used to be 0.2 - 80 = -79.8.
    expect(vs30dAgo.delta_performance).toBeUndefined();
  });

  it("RE-RECORDED: with ZERO CWV rows in the prior window, delta_performance is omitted — the null-vs-undefined mismatch that silently computed it as ctr - 0 is fixed", async () => {
    const property = await makeGscProperty({ projectId });
    // Only a current-window row; deliberately NO prior-window gsc_daily row
    // and NO cwv_runs row at all, so AVG(performance_score) truly aggregates
    // zero rows and is SQL NULL.
    await makeDaily({
      propertyId: property.id,
      date: "2026-07-01",
      clicks: 10,
      impressions: 50,
      ctr: 0.3,
      position: 1,
    });

    await processT2Derive({ data: { projectId } });

    const projSnap = await db
      .select()
      .from(projectSnapshots)
      .where(eq(projectSnapshots.projectId, projectId));
    const metrics = projSnap[0]!.metrics as Record<string, number>;
    const vs30dAgo = projSnap[0]!.vs30dAgo as Record<string, unknown>;
    // Drizzle does not invoke a .mapWith() mapper when the aggregate is SQL
    // NULL, so the value arrives as `null`. The guard is now `!= null` rather
    // than `!== undefined`, so an absent score is treated as absent instead of
    // coercing to 0 in the subtraction.
    expect(metrics.ctr).toBeCloseTo(0.3, 5);
    expect(vs30dAgo.delta_performance).toBeUndefined();
  });

  it("RE-RECORDED: an averaged CWV metric of exactly 0 is preserved and distinguishable from 'never measured'", async () => {
    const page = await makePage({
      projectId,
      url: "https://example.com/zero-lcp",
    });
    await makeCwvRun({
      pageId: page.id,
      projectId,
      capturedAt: new Date("2026-07-01T00:00:00.000Z"),
      lcp: 0,
    });

    await processT2Derive({ data: { projectId } });

    const projSnap = await db
      .select()
      .from(projectSnapshots)
      .where(eq(projectSnapshots.projectId, projectId));
    const metrics = projSnap[0]!.metrics as Record<string, unknown>;
    // A real measurement of 0 used to be dropped by a falsy check, making it
    // indistinguishable from no measurement at all.
    expect(metrics.avg_lcp).toBe(0);
  });

  // -------------------------------------------------------------------
  // Chunking / batch size: hard limit of 10
  // -------------------------------------------------------------------

  it("top-10 hard limit: with 12 candidate queries and 12 candidate pages, only the top 10 by clicks are written; the bottom 2 of each are silently dropped", async () => {
    const property = await makeGscProperty({ projectId });
    for (let i = 1; i <= 12; i++) {
      const clicks = 13 - i; // q1=12 clicks ... q12=1 click
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-01",
        query: `q${i}`,
        clicks,
        impressions: clicks * 10,
        ctr: 0.1,
        position: 1,
      });
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-07-01",
        pageUrl: `https://example.com/p${i}`,
        clicks,
        impressions: clicks * 10,
        ctr: 0.1,
        position: 1,
      });
    }

    const result = await processT2Derive({ data: { projectId } });

    expect(result.querySnapshotsCount).toBe(10);
    expect(result.pageSnapshotsCount).toBe(10);

    const querySnaps = await db
      .select()
      .from(querySnapshots)
      .where(eq(querySnapshots.projectId, projectId));
    const queryNames = querySnaps.map((r) => r.query).sort();
    expect(queryNames).not.toContain("q11"); // clicks=2, dropped
    expect(queryNames).not.toContain("q12"); // clicks=1, dropped
    expect(queryNames).toContain("q1"); // clicks=12, kept

    const pageSnaps = await db
      .select()
      .from(pageSnapshots)
      .where(eq(pageSnapshots.projectId, projectId));
    expect(pageSnaps).toHaveLength(10);
  });

  // -------------------------------------------------------------------
  // Unassigned-keyword synthetic row
  // -------------------------------------------------------------------

  it("the unassigned-keyword synthetic row is appended to top queries and sorted by clicks alongside real queries", async () => {
    const property = await makeGscProperty({ projectId });
    await makeDailyQuery({
      propertyId: property.id,
      date: "2026-07-01",
      query: "high",
      clicks: 5,
      impressions: 50,
      ctr: 0.1,
      position: 1,
    });
    await makeDailyQuery({
      propertyId: property.id,
      date: "2026-07-01",
      query: "low",
      clicks: 1,
      impressions: 10,
      ctr: 0.1,
      position: 1,
    });
    await makeUnassignedKeywordDaily({
      projectId,
      propertyId: property.id,
      date: "2026-07-01",
      clicks: 3,
      impressions: 30,
    });

    await processT2Derive({ data: { projectId } });

    const querySnaps = await db
      .select()
      .from(querySnapshots)
      .where(eq(querySnapshots.projectId, projectId));
    const byQuery = Object.fromEntries(querySnaps.map((r) => [r.query, r]));
    expect(Object.keys(byQuery).sort()).toEqual(
      ["high", "low", UNASSIGNED_KEYWORD_QUERY].sort(),
    );
    expect(byQuery[UNASSIGNED_KEYWORD_QUERY]).toEqual(
      expect.objectContaining({ clicks: 3, impressions: 30, position: null }),
    );
  });

  // -------------------------------------------------------------------
  // page_snapshots: fields intentionally never derived
  // -------------------------------------------------------------------

  it("(pinned as-is) page_snapshots.pageId/statusCode/renderingMode/avgCwvScore are always null — never populated from the matching `pages`/`gsc_daily_page.page_id`/`cwv_runs` rows even when they exist", async () => {
    const property = await makeGscProperty({ projectId });
    const page = await makePage({
      projectId,
      url: "https://example.com/matched",
      statusCode: 200,
      renderingMode: "static",
    });
    await makeDailyPage({
      propertyId: property.id,
      date: "2026-07-01",
      pageUrl: "https://example.com/matched",
      pageId: page.id, // present on gsc_daily_page, but getTopPages never selects it
      clicks: 20,
      impressions: 200,
      ctr: 0.1,
      position: 1,
    });
    await makeCwvRun({
      pageId: page.id,
      projectId,
      capturedAt: new Date("2026-07-01T00:00:00.000Z"),
      performanceScore: 95,
    });

    await processT2Derive({ data: { projectId } });

    const pageSnaps = await db
      .select()
      .from(pageSnapshots)
      .where(eq(pageSnapshots.projectId, projectId));
    expect(pageSnaps).toHaveLength(1);
    expect(pageSnaps[0]).toEqual(
      expect.objectContaining({
        pageId: null,
        statusCode: null,
        renderingMode: null,
        avgCwvScore: null,
      }),
    );
  });

  // -------------------------------------------------------------------
  // Idempotency: delete-then-insert, not upsert or append
  // -------------------------------------------------------------------

  it("idempotency: re-running deletes and reinserts rather than duplicating — row counts stay stable and values reflect the latest DB state", async () => {
    const property = await makeGscProperty({ projectId });
    const [dailyRow] = await db
      .insert(gscDaily)
      .values({
        projectGscPropertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 5,
      })
      .returning();

    await processT2Derive({ data: { projectId } });
    const firstRun = await db
      .select()
      .from(projectSnapshots)
      .where(eq(projectSnapshots.projectId, projectId));
    expect(firstRun).toHaveLength(1);
    expect((firstRun[0]!.metrics as Record<string, number>).clicks).toBe(10);

    await db
      .update(gscDaily)
      .set({ clicks: 25 })
      .where(eq(gscDaily.projectGscPropertyId, dailyRow!.projectGscPropertyId));
    await processT2Derive({ data: { projectId } });

    const secondRun = await db
      .select()
      .from(projectSnapshots)
      .where(eq(projectSnapshots.projectId, projectId));
    expect(secondRun).toHaveLength(1); // still exactly one row for the date, not two
    expect((secondRun[0]!.metrics as Record<string, number>).clicks).toBe(25); // reflects the update, not the stale first value
  });

  // -------------------------------------------------------------------
  // Clock: JS fake-timer Date vs Postgres DEFAULT now()
  // -------------------------------------------------------------------

  describe("clock", () => {
    it("project_snapshots/query_snapshots/page_snapshots/query_volatilities.calculatedAt are stamped by Postgres's real now(), NOT the faked JS clock", async () => {
      const property = await makeGscProperty({ projectId });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 1,
      });
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-01",
        query: "alpha",
        clicks: 5,
        impressions: 50,
        ctr: 0.1,
        position: 1,
      });

      const realNowMs = performance.timeOrigin + performance.now();
      await processT2Derive({ data: { projectId } });

      const projSnap = await db
        .select()
        .from(projectSnapshots)
        .where(eq(projectSnapshots.projectId, projectId));
      const calculatedAt = projSnap[0]!.calculatedAt as unknown as Date;
      // FIXED_NOW is 2026-07-15 — far from the real test-run wall clock. If
      // calculatedAt tracked the fake clock it would equal FIXED_NOW exactly.
      expect(calculatedAt.getTime()).not.toBe(FIXED_NOW.getTime());
      expect(Math.abs(calculatedAt.getTime() - realNowMs)).toBeLessThan(60_000);

      const querySnap = await db
        .select()
        .from(querySnapshots)
        .where(eq(querySnapshots.projectId, projectId));
      const queryCalculatedAt = querySnap[0]!.calculatedAt as unknown as Date;
      expect(queryCalculatedAt.getTime()).not.toBe(FIXED_NOW.getTime());
    });
  });

  // -------------------------------------------------------------------
  // Volatility score boundary
  // -------------------------------------------------------------------

  it("volatility score boundary: fewer than 2 daily data points -> exactly 0; 2+ points with variance -> a positive score", async () => {
    const property = await makeGscProperty({ projectId });
    await makeDailyQuery({
      propertyId: property.id,
      date: "2026-07-01",
      query: "steady",
      clicks: 10,
      impressions: 100,
      ctr: 0.1,
      position: 1,
    });
    await makeDailyQuery({
      propertyId: property.id,
      date: "2026-07-01",
      query: "volatile",
      clicks: 10,
      impressions: 100,
      ctr: 0.1,
      position: 1,
    });
    await makeDailyQuery({
      propertyId: property.id,
      date: "2026-07-02",
      query: "volatile",
      clicks: 50,
      impressions: 500,
      ctr: 0.1,
      position: 1,
    });

    await processT2Derive({ data: { projectId } });

    const volatilities = await db
      .select()
      .from(queryVolatilities)
      .where(eq(queryVolatilities.projectId, projectId));
    const byQuery = Object.fromEntries(volatilities.map((r) => [r.query, r]));
    expect(byQuery.steady!.volatilityScore).toBe(0); // 1 data point
    expect(byQuery.volatile!.volatilityScore as number).toBeGreaterThan(0); // 2 data points, [10, 50]
  });

  // -------------------------------------------------------------------
  // Job state on failure
  // -------------------------------------------------------------------

  describe("job state on failure", () => {
    // RE-RECORDED (spec 3.1). `runT2Derive` now raises the missing project as
    // a `ServiceError(404, ...)` -- the layer-correct way for a service to say
    // "this input names nothing", since services can no more import bullmq
    // than they can import h3 -- and the processor translates any 4xx through
    // `toJobError` (server/workers/lib/job-failures.ts) into an
    // UnrecoverableError. The message is byte-identical to what it was; only
    // the class and the retry behaviour changed. Both side-effect assertions
    // below are unchanged.
    it("project not found: throws UnrecoverableError so BullMQ dead-letters instead of retrying", async () => {
      const nonExistentProjectId = 999_999;

      await expect(
        processT2Derive({ data: { projectId: nonExistentProjectId } }),
      ).rejects.toThrow(`Project ${nonExistentProjectId} not found`);

      try {
        await processT2Derive({ data: { projectId: nonExistentProjectId } });
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect(err).toBeInstanceOf(UnrecoverableError);
      }

      const projSnap = await db
        .select()
        .from(projectSnapshots)
        .where(eq(projectSnapshots.projectId, nonExistentProjectId));
      expect(projSnap).toHaveLength(0);
      expect(cacheWarmAddMock).not.toHaveBeenCalled();
    });
  });
});
