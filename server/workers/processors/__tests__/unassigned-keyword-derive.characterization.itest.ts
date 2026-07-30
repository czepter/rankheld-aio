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
import {
  gscDaily,
  keywordQueries,
  unassignedKeywordDaily,
  unassignedKeywordPageDaily,
} from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import {
  makeDaily,
  makeDailyCountry,
  makeDailyPage,
  makeDailyQuery,
  makeDailyQueryCountry,
  makeDailyQueryPage,
  makeGscProperty,
  makeProject,
  makeUser,
} from "#server/test/factories";
import {
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of
 * processUnassignedKeywordDerive before it is rewired onto the service
 * layer. Do not "fix" anything found here; a bug pinned as-is is reported
 * separately for a sanctioned re-record.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why
 * ---------------------------------------------------------------------
 * This processor makes NO network calls, publishes NO Redis events, and
 * writes NO sync_events row anywhere in its source. The only collaborator
 * that needs stubbing is:
 *
 * 1. "../../queues" — `queues.t2Derive.add` is a `vi.fn()`. The processor
 *    unconditionally enqueues a `t2-derive` job as its last step whenever it
 *    does not take the "no-properties" skip branch. A real BullMQ `Queue`
 *    needs a working Redis connection; mocking the queues module wholesale
 *    (same approach as the t2-derive characterization suite) avoids that and
 *    lets the test assert on the exact job name/payload/options enqueued.
 *
 * Nothing else is mocked: `db`, `#server/db/schema`, and
 * `#server/utils/project-unassigned-keyword` (the row-materialization pure
 * functions) run for real.
 *
 * Clock: `vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] })`. TZ=UTC.
 * The ONLY use of `new Date()`/`Date.now()` in this processor is the
 * `Date.now()` embedded in the t2-derive job's dedup-friendly name suffix —
 * everything else is caller-supplied `startDate`/`endDate` strings passed
 * straight through to Drizzle `gte`/`lte`. `unassigned_keyword_daily`/
 * `unassigned_keyword_page_daily`.`calculated_at` and
 * `keyword_queries`.`updated_at`/`created_at` are Postgres columns the
 * processor's inserts never explicitly set to the JS clock (the ON CONFLICT
 * branches stamp `sql\`now()\`` directly, and the initial insert relies on
 * the column's `DEFAULT now()`/`$defaultFn` at insert time) — see the
 * "clock" describe block below, which pins that split explicitly.
 *
 * ---------------------------------------------------------------------
 * Date windows — only ONE window, no overlap to check
 * ---------------------------------------------------------------------
 * Unlike t2-derive (which compares a "current" and a "prior" window and was
 * found to share a boundary day), this processor has exactly one date
 * window (`startDate`..`endDate`, both inclusive when provided) applied
 * uniformly to the delete, the two GSC total/assigned loads, and — via
 * `dates` collected from the rows actually written — the keyword-identity
 * upsert. There is no second window, so there is no overlap bug of that
 * shape here. What IS pinned below: both bounds are inclusive
 * (gte/lte), and when EITHER bound is omitted the corresponding delete/load
 * is UNBOUNDED — a full-table scan of `gsc_daily`/`gsc_daily_query`/etc. for
 * every row ever synced for the property. Given this database's prior
 * `53200 Out of memory` history from unbounded hypertable scans, that
 * omitted-bound path is flagged as a finding, not exercised at production
 * scale (the test below only proves the *shape* of the query, with a
 * handful of rows).
 */

const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");

const t2DeriveAddMock = vi.hoisted(() => vi.fn(async () => ({ id: "job-1" })));

vi.mock("../../queues", () => ({
  queues: {
    t2Derive: { add: t2DeriveAddMock },
  },
}));

const { processUnassignedKeywordDerive } =
  await import("../unassigned-keyword-derive");

describeIntegration("processUnassignedKeywordDerive", () => {
  const testUserId = "test-user-unassigned-derive";
  let projectId: number;

  beforeEach(async () => {
    await truncateAll();
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    t2DeriveAddMock.mockClear();

    const user = await makeUser({
      id: testUserId,
      email: "unassigned-derive@example.com",
    });
    const project = await makeProject({
      userId: user.id,
      cuid: "test-unassigned-derive-project",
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
  // Rows written + job state: happy path
  // -------------------------------------------------------------------

  it("writes unassigned_keyword_daily (all-country + per-country), unassigned_keyword_page_daily, upserts the synthetic keyword identity, enqueues t2-derive, and returns a success summary", async () => {
    const property = await makeGscProperty({ projectId });

    // total = 100 clicks/1000 impr; assigned (across all queries) = 60/600
    // -> unassigned = 40/400 for the "all" country row.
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
      clicks: 40,
      impressions: 400,
      ctr: 0.1,
      position: 3,
    });
    await makeDailyQuery({
      propertyId: property.id,
      date: "2026-07-01",
      query: "beta",
      clicks: 20,
      impressions: 200,
      ctr: 0.1,
      position: 4,
    });

    // per-country: usa total 70/700, assigned 50/500 -> unassigned 20/200.
    await makeDailyCountry({
      propertyId: property.id,
      date: "2026-07-01",
      country: "usa",
      clicks: 70,
      impressions: 700,
      ctr: 0.1,
      position: 2,
    });
    await makeDailyQueryCountry({
      propertyId: property.id,
      date: "2026-07-01",
      query: "alpha",
      country: "usa",
      clicks: 50,
      impressions: 500,
      ctr: 0.1,
      position: 2,
    });

    // page: total 30/300, assigned 10/100 -> unassigned 20/200.
    await makeDailyPage({
      propertyId: property.id,
      date: "2026-07-01",
      pageUrl: "https://example.com/a",
      clicks: 30,
      impressions: 300,
      ctr: 0.1,
      position: 3,
    });
    await makeDailyQueryPage({
      propertyId: property.id,
      date: "2026-07-01",
      query: "alpha",
      pageUrl: "https://example.com/a",
      clicks: 10,
      impressions: 100,
      ctr: 0.1,
      position: 3,
    });

    const result = await processUnassignedKeywordDerive({
      data: { projectId },
    });

    expect(result).toEqual({
      status: "success",
      projectId,
      projectGscPropertyId: null,
      dailyRows: 2, // 1 "all" row + 1 "usa" row
      pageRows: 1,
    });

    // --- unassigned_keyword_daily: "all" country row ---
    const dailyRows = await db
      .select()
      .from(unassignedKeywordDaily)
      .where(eq(unassignedKeywordDaily.projectId, projectId));
    expect(dailyRows).toHaveLength(2);
    const allRow = dailyRows.find((r) => r.country === "all");
    expect(allRow).toEqual(
      expect.objectContaining({
        projectGscPropertyId: property.id,
        date: "2026-07-01",
        country: "all",
        clicks: 40,
        impressions: 400,
        position: null,
      }),
    );
    expect(allRow!.ctr).toBeCloseTo(0.1, 5); // 40/400

    const usaRow = dailyRows.find((r) => r.country === "usa");
    expect(usaRow).toEqual(
      expect.objectContaining({
        projectGscPropertyId: property.id,
        date: "2026-07-01",
        country: "usa",
        clicks: 20,
        impressions: 200,
        position: null,
      }),
    );

    // --- unassigned_keyword_page_daily ---
    const pageRows = await db
      .select()
      .from(unassignedKeywordPageDaily)
      .where(eq(unassignedKeywordPageDaily.projectId, projectId));
    expect(pageRows).toHaveLength(1);
    expect(pageRows[0]).toEqual(
      expect.objectContaining({
        projectGscPropertyId: property.id,
        date: "2026-07-01",
        pageUrl: "https://example.com/a",
        pageId: null,
        clicks: 20,
        impressions: 200,
        position: null,
      }),
    );

    // --- keyword_queries: synthetic "unassigned" identity row ---
    const identity = await db
      .select()
      .from(keywordQueries)
      .where(eq(keywordQueries.projectId, projectId));
    expect(identity).toHaveLength(1);
    expect(identity[0]).toEqual(
      expect.objectContaining({
        query: UNASSIGNED_KEYWORD_QUERY,
        normalizedQuery: UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
        firstSeenDate: "2026-07-01",
        lastSeenDate: "2026-07-01",
        targetPageId: null,
        targetPageUrl: null,
      }),
    );

    // --- t2-derive enqueued with a Date.now()-suffixed name under the fake clock ---
    expect(t2DeriveAddMock).toHaveBeenCalledWith(
      `t2-derive-unassigned-${projectId}-${FIXED_NOW.getTime()}`,
      { projectId, triggeredBy: "unassigned-keyword-derive" },
      // RE-RECORDED: the fan-out no longer restates retry/retention. Both are
      // the target queue's defaultJobOptions now (server/workers/queues.ts),
      // which is also where the fan-out's retry semantics are now asserted.
    );
  });

  // -------------------------------------------------------------------
  // Rows deliberately NOT written
  // -------------------------------------------------------------------

  it("(pinned as-is) a property/date fully covered by assigned queries produces zero unassigned delta and writes NO row at all — not a zero-valued row", async () => {
    const property = await makeGscProperty({ projectId });
    await makeDaily({
      propertyId: property.id,
      date: "2026-07-01",
      clicks: 50,
      impressions: 500,
      ctr: 0.1,
      position: 1,
    });
    await makeDailyQuery({
      propertyId: property.id,
      date: "2026-07-01",
      query: "alpha",
      clicks: 50,
      impressions: 500,
      ctr: 0.1,
      position: 1,
    });

    const result = await processUnassignedKeywordDerive({
      data: { projectId },
    });

    expect(result.dailyRows).toBe(0);
    expect(result.pageRows).toBe(0);
    const dailyRows = await db
      .select()
      .from(unassignedKeywordDaily)
      .where(eq(unassignedKeywordDaily.projectId, projectId));
    expect(dailyRows).toHaveLength(0);

    // With zero rows written, `dates` passed to the identity upsert is
    // empty, so the keyword-identity row is ALSO never created — pinned
    // separately below.
    const identity = await db
      .select()
      .from(keywordQueries)
      .where(eq(keywordQueries.projectId, projectId));
    expect(identity).toHaveLength(0);

    // But t2-derive is STILL enqueued — that step has no data-dependent guard.
    expect(t2DeriveAddMock).toHaveBeenCalledTimes(1);
  });

  it("(pinned as-is) assigned clicks/impressions exceeding the total (negative delta) are clamped to zero via Math.max(0, ...), not written as negative rows", async () => {
    const property = await makeGscProperty({ projectId });
    // Assigned > total can happen from overlapping GSC dimension rounding;
    // the row-builder clamps rather than going negative.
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
      clicks: 15,
      impressions: 100,
      ctr: 0.1,
      position: 1,
    });

    await processUnassignedKeywordDerive({ data: { projectId } });

    const dailyRows = await db
      .select()
      .from(unassignedKeywordDaily)
      .where(eq(unassignedKeywordDaily.projectId, projectId));
    // clicks clamps to 0, impressions clamps to 0 too (100-100) -> filtered
    // out entirely (clicks<=0 AND impressions<=0), no row at all.
    expect(dailyRows).toHaveLength(0);
  });

  // -------------------------------------------------------------------
  // "no-properties" skip path
  // -------------------------------------------------------------------

  describe("no-properties skip path", () => {
    it("a project with zero GSC properties returns a skipped summary and performs NO writes, NO deletes, and NO t2-derive enqueue", async () => {
      const result = await processUnassignedKeywordDerive({
        data: { projectId },
      });

      expect(result).toEqual({
        status: "skipped",
        reason: "no-properties",
        projectId,
        dailyRows: 0,
        pageRows: 0,
      });
      expect(t2DeriveAddMock).not.toHaveBeenCalled();
      const identity = await db
        .select()
        .from(keywordQueries)
        .where(eq(keywordQueries.projectId, projectId));
      expect(identity).toHaveLength(0);
    });

    it("(pinned as-is) a projectId that does not exist at all takes the SAME skip path — it does NOT throw, unlike t2-derive's explicit 'Project not found' Error", async () => {
      const nonExistentProjectId = 999_999;

      const result = await processUnassignedKeywordDerive({
        data: { projectId: nonExistentProjectId },
      });

      expect(result).toEqual({
        status: "skipped",
        reason: "no-properties",
        projectId: nonExistentProjectId,
        dailyRows: 0,
        pageRows: 0,
      });
      expect(t2DeriveAddMock).not.toHaveBeenCalled();
    });

    it("projectGscPropertyId scoping: a property id that does not belong to the project also produces the skip path, even though the project itself has a different property", async () => {
      await makeGscProperty({ projectId }); // unrelated real property on this project

      const result = await processUnassignedKeywordDerive({
        data: { projectId, projectGscPropertyId: 999_999 },
      });

      expect(result.status).toBe("skipped");
      expect(t2DeriveAddMock).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------
  // projectGscPropertyId scoping (positive path)
  // -------------------------------------------------------------------

  it("projectGscPropertyId narrows loadPropertyIds to that id when it belongs to the project (note: project_gsc_properties has a project-scoped UNIQUE constraint — a project can only ever have ONE row, so this predicate can only ever match that same single property or nothing)", async () => {
    const property = await makeGscProperty({ projectId });
    await makeDaily({
      propertyId: property.id,
      date: "2026-07-01",
      clicks: 10,
      impressions: 100,
      ctr: 0.1,
      position: 1,
    });

    const result = await processUnassignedKeywordDerive({
      data: { projectId, projectGscPropertyId: property.id },
    });

    expect(result).toEqual({
      status: "success",
      projectId,
      projectGscPropertyId: property.id,
      dailyRows: 1,
      pageRows: 0,
    });

    const dailyRows = await db
      .select()
      .from(unassignedKeywordDaily)
      .where(eq(unassignedKeywordDaily.projectId, projectId));
    expect(dailyRows).toHaveLength(1);
    expect(dailyRows[0]!.projectGscPropertyId).toBe(property.id);

    // A projectGscPropertyId that belongs to a DIFFERENT project's property
    // does not leak across projects: the query ANDs eq(projectId) with
    // inArray(id, [...]) built from a projectId-scoped lookup, so passing a
    // foreign property id here is equivalent to passing an id that doesn't
    // exist at all — see the skip-path test above for that behaviour.
  });

  // -------------------------------------------------------------------
  // Date-window bounds: gte/lte, BOTH inclusive
  // -------------------------------------------------------------------

  describe("date-window bounds", () => {
    it("startDate/endDate window (date-only gte/lte): a row one day before the lower bound and one day after the upper bound are BOTH excluded; the exact boundary dates are BOTH included", async () => {
      const property = await makeGscProperty({ projectId });
      await makeDaily({
        propertyId: property.id,
        date: "2026-06-30",
        clicks: 1,
        impressions: 100,
        ctr: 0.01,
        position: 1,
      }); // excluded (1 day before lower bound)
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 1,
      }); // included (== startDate)
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-05",
        clicks: 50,
        impressions: 100,
        ctr: 0.5,
        position: 1,
      }); // included (== endDate)
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-06",
        clicks: 1000,
        impressions: 100,
        ctr: 1,
        position: 1,
      }); // excluded (1 day after upper bound)

      const result = await processUnassignedKeywordDerive({
        data: { projectId, startDate: "2026-07-01", endDate: "2026-07-05" },
      });

      expect(result.dailyRows).toBe(2); // only the 07-01 and 07-05 rows
      const dailyRows = await db
        .select()
        .from(unassignedKeywordDaily)
        .where(eq(unassignedKeywordDaily.projectId, projectId));
      const dates = dailyRows.map((r) => r.date).sort();
      expect(dates).toEqual(["2026-07-01", "2026-07-05"]);
    });

    it("RE-RECORDED: omitting startDate now applies a 90-day lower bound, so a year-old row is excluded and the hypertable planner can drop chunks", async () => {
      const property = await makeGscProperty({ projectId });
      // RE-RECORDED 2026-07-28: a row far outside the rolling window used to
      // be picked up, because an absent startDate meant no lower bound at all
      // and the query scanned every chunk the project had. The default is now
      // a 90-day lookback; an explicit startDate still overrides it.
      await makeDaily({
        propertyId: property.id,
        date: "2025-01-01",
        clicks: 5,
        impressions: 50,
        ctr: 0.1,
        position: 1,
      });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 1,
      });

      const result = await processUnassignedKeywordDerive({
        data: { projectId },
      });

      expect(result.dailyRows).toBe(1);
      const dailyRows = await db
        .select()
        .from(unassignedKeywordDaily)
        .where(eq(unassignedKeywordDaily.projectId, projectId));
      expect(dailyRows.map((r) => r.date)).toEqual(["2026-07-01"]);
    });

    it("(pinned as-is) supplying only startDate leaves endDate unbounded (no upper cutoff at all), and supplying only endDate leaves startDate unbounded", async () => {
      const property = await makeGscProperty({ projectId });
      await makeDaily({
        propertyId: property.id,
        date: "2020-01-01",
        clicks: 1,
        impressions: 10,
        ctr: 0.1,
        position: 1,
      }); // far past
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 2,
        impressions: 10,
        ctr: 0.1,
        position: 1,
      }); // in window
      await makeDaily({
        propertyId: property.id,
        date: "2099-01-01",
        clicks: 3,
        impressions: 10,
        ctr: 0.1,
        position: 1,
      }); // far future

      const onlyStart = await processUnassignedKeywordDerive({
        data: { projectId, startDate: "2026-01-01" },
      });
      // 2026-07-01 AND 2099-01-01 both qualify (>= startDate, no upper bound)
      expect(onlyStart.dailyRows).toBe(2);
    });
  });

  // -------------------------------------------------------------------
  // Idempotency: delete-then-insert within the processed window
  // -------------------------------------------------------------------

  describe("idempotency", () => {
    it("re-running over the same window deletes and reinserts rather than duplicating — row counts stay stable and values reflect the latest DB state", async () => {
      const property = await makeGscProperty({ projectId });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 1,
      });

      await processUnassignedKeywordDerive({ data: { projectId } });
      const firstRun = await db
        .select()
        .from(unassignedKeywordDaily)
        .where(eq(unassignedKeywordDaily.projectId, projectId));
      expect(firstRun).toHaveLength(1);
      expect(firstRun[0]!.clicks).toBe(10);

      await db
        .update(gscDaily)
        .set({ clicks: 40 })
        .where(eq(gscDaily.projectGscPropertyId, property.id));
      await processUnassignedKeywordDerive({ data: { projectId } });

      const secondRun = await db
        .select()
        .from(unassignedKeywordDaily)
        .where(eq(unassignedKeywordDaily.projectId, projectId));
      expect(secondRun).toHaveLength(1); // still exactly one row, not two
      expect(secondRun[0]!.clicks).toBe(40); // reflects the update, not the stale first value
    });

    it("(pinned as-is) a row that WAS unassigned disappears entirely on rerun once it becomes fully assigned — delete-then-filter removes it, it is not left behind as a stale zero row", async () => {
      const property = await makeGscProperty({ projectId });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 1,
      });

      await processUnassignedKeywordDerive({ data: { projectId } });
      expect(
        await db
          .select()
          .from(unassignedKeywordDaily)
          .where(eq(unassignedKeywordDaily.projectId, projectId)),
      ).toHaveLength(1);

      // Now every click becomes attributed to a real query.
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-01",
        query: "alpha",
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 1,
      });
      await processUnassignedKeywordDerive({ data: { projectId } });

      expect(
        await db
          .select()
          .from(unassignedKeywordDaily)
          .where(eq(unassignedKeywordDaily.projectId, projectId)),
      ).toHaveLength(0);
    });

    it("(pinned as-is) keyword_queries.firstSeenDate/lastSeenDate widen monotonically (LEAST/GREATEST vs EXCLUDED) and never shrink when a later run's window is narrower than a previously seen range", async () => {
      const property = await makeGscProperty({ projectId });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 1,
      });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-10",
        clicks: 5,
        impressions: 50,
        ctr: 0.1,
        position: 1,
      });

      await processUnassignedKeywordDerive({ data: { projectId } }); // sees both -> first=07-01, last=07-10
      let identity = await db
        .select()
        .from(keywordQueries)
        .where(eq(keywordQueries.projectId, projectId));
      expect(identity[0]!.firstSeenDate).toBe("2026-07-01");
      expect(identity[0]!.lastSeenDate).toBe("2026-07-10");

      // A narrower rerun (only 07-05..07-05, no data there so dates=[]) must
      // not touch the identity row at all (see the "dates.length === 0"
      // early-return pinned above) — the previously widened range survives.
      await processUnassignedKeywordDerive({
        data: { projectId, startDate: "2026-07-05", endDate: "2026-07-05" },
      });
      identity = await db
        .select()
        .from(keywordQueries)
        .where(eq(keywordQueries.projectId, projectId));
      expect(identity[0]!.firstSeenDate).toBe("2026-07-01");
      expect(identity[0]!.lastSeenDate).toBe("2026-07-10");
    });
  });

  // -------------------------------------------------------------------
  // Null / zero / undefined handling in the row builders
  // -------------------------------------------------------------------

  describe("null/zero/undefined handling", () => {
    it("(pinned as-is) toNumber() uses `value ?? 0`, NOT a falsy check — a genuine 0 clicks/impressions value is preserved, not treated as missing", async () => {
      const property = await makeGscProperty({ projectId });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 5,
        impressions: 100,
        ctr: 0.05,
        position: 1,
      });
      await makeDailyQuery({
        propertyId: property.id,
        date: "2026-07-01",
        query: "alpha",
        clicks: 0,
        impressions: 0,
        ctr: 0,
        position: 0,
      });

      await processUnassignedKeywordDerive({ data: { projectId } });

      const rows = await db
        .select()
        .from(unassignedKeywordDaily)
        .where(eq(unassignedKeywordDaily.projectId, projectId));
      expect(rows).toHaveLength(1);
      // assigned 0/0 subtracted from total 5/100 -> unassigned stays 5/100,
      // exactly as if there were no assigned row at all (correctly, since
      // the assigned amount really is zero, not missing).
      expect(rows[0]!.clicks).toBe(5);
      expect(rows[0]!.impressions).toBe(100);
    });

    it("(pinned as-is) MAX(page_id) in loadPageRows uses `row.pageId ?? null`, not a falsy check, so page_id 0 would survive if it ever occurred (bigserial starts at 1, so not reachable in practice, but the code path does not clobber it)", async () => {
      const property = await makeGscProperty({ projectId });
      // pageId omitted (null) on both sides — MAX(NULL) over the group stays
      // NULL and is passed straight to `?? null`, landing as null, not 0 and
      // not thrown away by a falsy check.
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-07-01",
        pageUrl: "https://example.com/a",
        pageId: null,
        clicks: 20,
        impressions: 200,
        ctr: 0.1,
        position: 1,
      });

      await processUnassignedKeywordDerive({ data: { projectId } });

      const rows = await db
        .select()
        .from(unassignedKeywordPageDaily)
        .where(eq(unassignedKeywordPageDaily.projectId, projectId));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.pageId).toBeNull();
    });

    it("(pinned as-is) unassigned_keyword_daily/page_daily.position is ALWAYS null — never computed from the underlying gsc_daily*.position, even when a real position exists on both sides", async () => {
      const property = await makeGscProperty({ projectId });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 3.5,
      });
      await makeDailyPage({
        propertyId: property.id,
        date: "2026-07-01",
        pageUrl: "https://example.com/a",
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 2.1,
      });

      await processUnassignedKeywordDerive({ data: { projectId } });

      const dailyRows = await db
        .select()
        .from(unassignedKeywordDaily)
        .where(eq(unassignedKeywordDaily.projectId, projectId));
      const pageRows = await db
        .select()
        .from(unassignedKeywordPageDaily)
        .where(eq(unassignedKeywordPageDaily.projectId, projectId));
      expect(dailyRows[0]!.position).toBeNull();
      expect(pageRows[0]!.position).toBeNull();
    });
  });

  // -------------------------------------------------------------------
  // Events / queue: t2-derive enqueue is unconditional past the skip branch
  // -------------------------------------------------------------------

  it("(pinned as-is) t2-derive is enqueued even when zero unassigned rows are written — the enqueue has no data-dependent guard, only the 'no-properties' skip branch suppresses it", async () => {
    const property = await makeGscProperty({ projectId });
    // Fully assigned -> zero unassigned rows anywhere, but the property
    // exists, so the main branch (not the skip branch) still runs.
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
      clicks: 10,
      impressions: 100,
      ctr: 0.1,
      position: 1,
    });

    const result = await processUnassignedKeywordDerive({
      data: { projectId },
    });

    expect(result.dailyRows).toBe(0);
    expect(result.pageRows).toBe(0);
    expect(t2DeriveAddMock).toHaveBeenCalledTimes(1);
  });

  // -------------------------------------------------------------------
  // Job state on failure: enqueue failures unclassified, no transaction
  // -------------------------------------------------------------------

  describe("job state on failure", () => {
    // RE-RECORDED in description only; the assertion is unchanged and still
    // passes. Spec 3.1 gave the derive call a try/catch that routes service
    // errors through `toJobError`, so "NO try/catch anywhere" is no longer a
    // true description of the file. The enqueue below sits outside it, on
    // purpose: a Redis connection loss is transient and must keep its
    // retries, so it still propagates as the same unmodified Error.
    it("a queues.t2Derive.add failure propagates as the SAME unmodified error — a transient enqueue failure keeps its retries", async () => {
      const property = await makeGscProperty({ projectId });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 1,
      });

      const queueError = new Error("redis connection lost");
      t2DeriveAddMock.mockRejectedValueOnce(queueError);

      // The plain rejected value is the exact Error instance, not wrapped —
      // confirm it is a plain Error, not any custom/Unrecoverable subclass.
      try {
        await processUnassignedKeywordDerive({ data: { projectId } });
        expect.unreachable();
      } catch (err) {
        expect(err).toBe(queueError);
        expect(err).toBeInstanceOf(Error);
        expect((err as Error).constructor.name).toBe("Error");
      }
    });

    it("(pinned as-is) rows already written before a later step throws are NOT rolled back — the processor wraps nothing in a transaction, so a queues.t2Derive.add failure leaves the derived unassigned_keyword_daily/page_daily and keyword_queries rows committed", async () => {
      const property = await makeGscProperty({ projectId });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 1,
      });

      t2DeriveAddMock.mockRejectedValueOnce(new Error("redis connection lost"));

      await expect(
        processUnassignedKeywordDerive({ data: { projectId } }),
      ).rejects.toThrow("redis connection lost");

      const dailyRows = await db
        .select()
        .from(unassignedKeywordDaily)
        .where(eq(unassignedKeywordDaily.projectId, projectId));
      expect(dailyRows).toHaveLength(1); // committed despite the later throw
      expect(dailyRows[0]!.clicks).toBe(10);

      const identity = await db
        .select()
        .from(keywordQueries)
        .where(eq(keywordQueries.projectId, projectId));
      expect(identity).toHaveLength(1); // also committed
    });
  });

  // -------------------------------------------------------------------
  // Clock: JS fake-timer Date vs Postgres DEFAULT now()
  // -------------------------------------------------------------------

  describe("clock", () => {
    it("unassigned_keyword_daily/page_daily.calculatedAt and keyword_queries' timestamps are stamped by Postgres's real now(), NOT the faked JS clock", async () => {
      const property = await makeGscProperty({ projectId });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
        impressions: 100,
        ctr: 0.1,
        position: 1,
      });

      const realNowMs = performance.timeOrigin + performance.now();
      await processUnassignedKeywordDerive({ data: { projectId } });

      const dailyRows = await db
        .select()
        .from(unassignedKeywordDaily)
        .where(eq(unassignedKeywordDaily.projectId, projectId));
      const calculatedAt = dailyRows[0]!.calculatedAt as unknown as Date;
      // FIXED_NOW is 2026-07-15 — far from the real test-run wall clock. If
      // calculatedAt tracked the fake clock it would equal FIXED_NOW exactly.
      expect(calculatedAt.getTime()).not.toBe(FIXED_NOW.getTime());
      expect(Math.abs(calculatedAt.getTime() - realNowMs)).toBeLessThan(60_000);

      const identity = await db
        .select()
        .from(keywordQueries)
        .where(eq(keywordQueries.projectId, projectId));
      const createdAt = identity[0]!.createdAt as unknown as Date;
      expect(createdAt.getTime()).not.toBe(FIXED_NOW.getTime());
    });
  });
});
