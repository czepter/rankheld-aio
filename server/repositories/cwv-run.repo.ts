import { and, desc, eq, gte, isNull, lt, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { sqlList } from "#server/repositories/sql-list";
import { cwvRuns } from "#server/db/schema.postgres";
import { subtractDaysIso } from "#server/utils/date-window";

/**
 * New repository (sub-project 5, workers-onto-service-layer): backs
 * server/workers/processors/cwv-scheduled.ts, cwv-on-discovery.ts and
 * t2-derive.ts, none of which had a `cwv_runs`-owning repository before this
 * sub-project. There was no existing `cwv*.repo.ts` to extend.
 */

export type CwvRunInsert = typeof cwvRuns.$inferInsert;
export type CwvRunRow = typeof cwvRuns.$inferSelect;

/**
 * The readers below answer for mobile only. `cwv_runs` also holds desktop
 * runs (RANKH-61), and every number they feed (the report, the OnPage
 * rollup, the attention counts, the snapshots) was mobile before desktop
 * existed and keeps that meaning. Desktop is read through
 * `cwv-run-detail.repo.ts` and `listLatestByPageAndDevice`.
 */
const isMobile = eq(cwvRuns.device, "mobile");

/**
 * A lab run has no INP: Lighthouse measures without user input, so what the
 * column may hold is not a field value, and showing it as INP would say
 * something no measurement supports. Readers return `null` until a field
 * data source exists; TBT is the lab metric for responsiveness.
 */
const hideLabInp = <Row extends { inp: number | null }>(row: Row): Row => ({
  ...row,
  inp: null,
});

/**
 * Insert one `cwv_runs` row. Always an append — no conflict target exists on
 * this table, and none of this repository's callers ever upsert.
 */
export async function insertRun(values: CwvRunInsert): Promise<CwvRunRow[]> {
  return db.insert(cwvRuns).values(values).returning();
}

/**
 * How far back `listByProjectIdOrderedByCapturedAtDesc` looks. The only
 * caller (server/services/cwv/report.ts's `getCwvReport`) reduces this to
 * the single latest run per `pageId` in JS, so it never needed the full
 * history — just enough of it to be sure every page's most recent run is
 * present. CWV runs land monthly on cron (`scheduleMonthlyCloudCwv`) or
 * once on page discovery, so 90 days is a 3x margin over the slowest
 * regular cadence, matching the convention used elsewhere in this codebase.
 * A page with no CWV run in 90 days simply drops out of the report, which
 * is the correct signal (no recent data) rather than a bug.
 */
const RECENT_RUNS_LOOKBACK_DAYS = 90;

function recentRunsLowerBound(now: Date = new Date()): Date {
  const isoDate = subtractDaysIso(
    now.toISOString().slice(0, 10),
    RECENT_RUNS_LOOKBACK_DAYS,
  );
  return new Date(`${isoDate}T00:00:00.000Z`);
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): every `cwv_runs` row
 * for a project captured in the last 90 days, newest `capturedAt` first —
 * see `recentRunsLowerBound` above for why. Moved from the identical
 * `db.select().from(cwvRuns).where(eq(cwvRuns.projectId,
 * projectId)).orderBy(desc(cwvRuns.capturedAt))` call in
 * server/api/projects/[cuid]/cwv.get.ts, which had no date bound at all.
 *
 * Failed runs (`error_message IS NOT NULL`) are excluded. cwv-on-discovery
 * now writes a row when a measurement fails instead of vanishing silently,
 * and that row necessarily has null metrics. The report's only caller
 * (`getCwvReport`) keeps the newest row per page and reads `row.lcp ?? 0`,
 * so an included failure row would take over as "latest" and render a page
 * that has never been measured successfully as 0/0/0 — which scores "good"
 * on all three vitals. Excluding them keeps the report meaning "the most
 * recent successful measurement", which is what it always meant back when a
 * failure wrote nothing.
 */
export async function listByProjectIdOrderedByCapturedAtDesc(
  projectId: number,
): Promise<CwvRunRow[]> {
  const rows = await db
    .select()
    .from(cwvRuns)
    .where(
      and(
        eq(cwvRuns.projectId, projectId),
        isMobile,
        gte(cwvRuns.capturedAt, recentRunsLowerBound()),
        isNull(cwvRuns.errorMessage),
      ),
    )
    .orderBy(desc(cwvRuns.capturedAt))
    .execute();
  return rows.map(hideLabInp);
}

export type LatestVitalsRow = {
  pageId: number;
  lcp: number | null;
  inp: number | null;
  cls: number | null;
  capturedAt: Date;
};

/**
 * The newest successful mobile run per page within the 90-day lookback window,
 * reduced to the 5 vital columns callers need. Uses `DISTINCT ON (page_id)`
 * ordered by `page_id, captured_at DESC` so Postgres can walk
 * `cwv_runs_project_page_captured_idx (project_id, page_id, captured_at DESC)`
 * instead of scanning and transferring full 22-column history.
 */
export async function listLatestVitalsByProjectId(
  projectId: number,
): Promise<LatestVitalsRow[]> {
  const rows = await db
    .selectDistinctOn([cwvRuns.pageId], {
      pageId: cwvRuns.pageId,
      lcp: cwvRuns.lcp,
      inp: cwvRuns.inp,
      cls: cwvRuns.cls,
      capturedAt: cwvRuns.capturedAt,
    })
    .from(cwvRuns)
    .where(
      and(
        eq(cwvRuns.projectId, projectId),
        isMobile,
        gte(cwvRuns.capturedAt, recentRunsLowerBound()),
        isNull(cwvRuns.errorMessage),
      ),
    )
    .orderBy(cwvRuns.pageId, desc(cwvRuns.capturedAt))
    .execute();
  return rows.map(hideLabInp);
}

export type LatestLcpRow = {
  pageId: number;
  lcp: number | null;
  capturedAt: Date;
};

/**
 * The two newest successful mobile runs per page within the 90-day lookback
 * window, reduced to the 3 columns needed to compute `latest.lcp - previous.lcp`
 * deltas in `movers.ts`. Uses `ROW_NUMBER() OVER (PARTITION BY page_id ORDER BY
 * captured_at DESC) <= 2` backed by `cwv_runs_project_page_captured_idx`.
 */
export async function listLatestTwoLcpByProjectId(
  projectId: number,
): Promise<LatestLcpRow[]> {
  const ranked = db
    .select({
      pageId: cwvRuns.pageId,
      lcp: cwvRuns.lcp,
      capturedAt: cwvRuns.capturedAt,
      rn: sql<number>`ROW_NUMBER() OVER (
        PARTITION BY ${cwvRuns.pageId}
        ORDER BY ${cwvRuns.capturedAt} DESC
      )`.as("rn"),
    })
    .from(cwvRuns)
    .where(
      and(
        eq(cwvRuns.projectId, projectId),
        isMobile,
        gte(cwvRuns.capturedAt, recentRunsLowerBound()),
        isNull(cwvRuns.errorMessage),
      ),
    )
    .as("ranked");

  return db
    .select({
      pageId: ranked.pageId,
      lcp: ranked.lcp,
      capturedAt: ranked.capturedAt,
    })
    .from(ranked)
    .where(lte(ranked.rn, 2))
    .orderBy(ranked.pageId, desc(ranked.capturedAt))
    .execute();
}

/**
 * Successful runs of a project captured in `[from, to)`, reduced to the
 * three vitals — the OnPage Verlauf's p75 series. Bounded on both ends: the
 * caller passes its window plus the staleness lookback, never "all history".
 */
export async function listVitalsByProjectInRange(
  projectId: number,
  from: Date,
  to: Date,
) {
  const rows = await db
    .select({
      pageId: cwvRuns.pageId,
      capturedAt: cwvRuns.capturedAt,
      lcp: cwvRuns.lcp,
      inp: cwvRuns.inp,
      cls: cwvRuns.cls,
    })
    .from(cwvRuns)
    .where(
      and(
        eq(cwvRuns.projectId, projectId),
        isMobile,
        gte(cwvRuns.capturedAt, from),
        lt(cwvRuns.capturedAt, to),
        isNull(cwvRuns.errorMessage),
      ),
    )
    .execute();
  return rows.map(hideLabInp);
}

/**
 * The single page's latest successful `cwv_runs` row, if any. Unlike
 * `listByProjectIdOrderedByCapturedAtDesc`, this is already scoped to one
 * page — the row count is small regardless of history depth, so no 90-day
 * lower bound is needed and the caller only ever wants the newest row.
 * Hits `cwv_runs_project_page_captured_idx (projectId, pageId, capturedAt
 * DESC)` directly via equality on its first two columns.
 */
export async function listByProjectAndPageIdOrderedByCapturedAtDesc(
  projectId: number,
  pageId: number,
): Promise<CwvRunRow[]> {
  const rows = await db
    .select()
    .from(cwvRuns)
    .where(
      and(
        eq(cwvRuns.projectId, projectId),
        eq(cwvRuns.pageId, pageId),
        isMobile,
        isNull(cwvRuns.errorMessage),
      ),
    )
    .orderBy(desc(cwvRuns.capturedAt))
    .limit(1)
    .execute();
  return rows.map(hideLabInp);
}

/**
 * Normalize a nullable SQL aggregate into `number | undefined`.
 *
 * Moved verbatim from `server/workers/processors/t2-derive.ts`. Two traps
 * this avoids, both of which were live bugs there:
 *
 * 1. A falsy check (`val ? parse(val) : undefined`) throws away a genuine 0,
 *    so a real measurement of zero became indistinguishable from "no data".
 * 2. Drizzle does NOT invoke a `.mapWith()` mapper when the column comes
 *    back NULL — the null passes straight through. Every consumer must test
 *    absence with `== null`, never `=== undefined`.
 */
export function toOptionalFloat(val: unknown): number | undefined {
  if (val === null || val === undefined) return undefined;
  const parsed = parseFloat(String(val));
  return Number.isNaN(parsed) ? undefined : parsed;
}

/**
 * Exported (not just used internally) because
 * `gsc-daily.repo.ts#priorWindowClicksAndCtrWithCwvPerformance` needs the
 * exact same mapper for the `cwv_runs.performance_score` column in its
 * `leftJoin` — see the doc comment there for why that query lives in
 * gsc-daily.repo.ts rather than here.
 */
export function toOptionalInt(val: unknown): number | undefined {
  if (val === null || val === undefined) return undefined;
  const parsed = parseInt(String(val), 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

export type CwvAverages = {
  avgLcp?: number;
  avgFid?: number;
  avgCls?: number;
  avgPerformanceScore?: number;
};

/**
 * Average CWV scores for a project's `cwv_runs` rows captured in
 * `[startDate, endDate]` (both inclusive) — moved verbatim from
 * `calculateProjectCwvAverages` in t2-derive.ts.
 */
export async function averagesByProjectAndWindow(
  projectId: number,
  startDate: Date,
  endDate: Date,
): Promise<CwvAverages> {
  const result = await db
    .select({
      avgLcp: sql<number>`COALESCE(AVG(${cwvRuns.lcp}), null)`.mapWith(
        toOptionalFloat,
      ),
      avgFid: sql<number>`COALESCE(AVG(${cwvRuns.fid}), null)`.mapWith(
        toOptionalFloat,
      ),
      avgCls: sql<number>`COALESCE(AVG(${cwvRuns.cls}), null)`.mapWith(
        toOptionalFloat,
      ),
      avgPerformanceScore:
        sql<number>`COALESCE(AVG(${cwvRuns.performanceScore}), null)`.mapWith(
          toOptionalInt,
        ),
    })
    .from(cwvRuns)
    .where(
      and(
        eq(cwvRuns.projectId, projectId),
        isMobile,
        gte(cwvRuns.capturedAt, startDate),
        lte(cwvRuns.capturedAt, endDate),
      ),
    );

  return result[0] || {};
}

/** A successful run against the one before it for the same page and device. */
export type VitalsTransitionRow = {
  pageId: number;
  capturedMs: number;
  device: string;
  lcp: number | null;
  inp: number | null;
  cls: number | null;
  prevLcp: number | null;
  prevInp: number | null;
  prevCls: number | null;
  /** Lighthouse scores, 0 to 100. */
  performanceScore: number | null;
  seoScore: number | null;
  prevPerformanceScore: number | null;
  prevSeoScore: number | null;
};

/**
 * Successful runs captured at or after `since`, each with the vitals of the
 * run before it (same page, same device), oldest first. A run without a
 * predecessor inside the bound is left out. Failed runs carry no metrics and
 * never take part, so a failure cannot read as a recovery.
 */
export async function listVitalsTransitions(
  projectId: number,
  since: Date,
): Promise<VitalsTransitionRow[]> {
  const rows = await db.execute<{
    page_id: number;
    captured_ms: number;
    device: string;
    lcp: number | null;
    inp: number | null;
    cls: number | null;
    prev_lcp: number | null;
    prev_inp: number | null;
    prev_cls: number | null;
    performance_score: number | null;
    seo_score: number | null;
    prev_performance_score: number | null;
    prev_seo_score: number | null;
  }>(sql`
    select page_id, captured_ms, device, lcp, inp, cls,
      prev_lcp, prev_inp, prev_cls,
      performance_score, seo_score, prev_performance_score, prev_seo_score
    from (
      select page_id,
        (extract(epoch from captured_at) * 1000)::float8 as captured_ms,
        (extract(epoch from lag(captured_at) over w) * 1000)::float8
          as prev_captured_ms,
        device, lcp, inp, cls, performance_score, seo_score,
        lag(lcp) over w as prev_lcp,
        lag(inp) over w as prev_inp,
        lag(cls) over w as prev_cls,
        lag(performance_score) over w as prev_performance_score,
        lag(seo_score) over w as prev_seo_score
      from cwv_runs
      where project_id = ${projectId}
        and captured_at >= ${since.toISOString()}::timestamptz
        and error_message is null
        and (lcp is not null or inp is not null or cls is not null
          or performance_score is not null or seo_score is not null)
      window w as (partition by page_id, device order by captured_at)
    ) t
    where prev_captured_ms is not null
    order by captured_ms
  `);

  return rows.map((row) => ({
    pageId: Number(row.page_id),
    capturedMs: Number(row.captured_ms),
    device: row.device,
    lcp: row.lcp,
    // A lab value is no INP; see `hideLabInp`.
    inp: null,
    cls: row.cls,
    prevLcp: row.prev_lcp,
    prevInp: null,
    prevCls: row.prev_cls,
    performanceScore: row.performance_score,
    seoScore: row.seo_score,
    prevPerformanceScore: row.prev_performance_score,
    prevSeoScore: row.prev_seo_score,
  }));
}

/** A failed run, and whether the run before it for the page and device worked. */
export type FailedRunRow = {
  pageId: number;
  capturedMs: number;
  device: string;
  errorMessage: string | null;
  previousWorked: boolean;
};

/**
 * Failed runs captured at or after `since`, oldest first, each marked with
 * whether the run before it succeeded. A failure with no run before it inside
 * the bound is left out: nothing shows that it followed a success.
 */
export async function listFailedRuns(
  projectId: number,
  since: Date,
): Promise<FailedRunRow[]> {
  const rows = await db.execute<{
    page_id: number;
    captured_ms: number;
    device: string;
    error_message: string | null;
    previous_worked: boolean;
  }>(sql`
    select page_id, captured_ms, device, error_message, previous_worked
    from (
      select page_id,
        (extract(epoch from captured_at) * 1000)::float8 as captured_ms,
        device, error_message,
        (lag(error_message) over w is null) as previous_worked,
        (lag(captured_at) over w) is not null as has_previous
      from cwv_runs
      where project_id = ${projectId}
        and captured_at >= ${since.toISOString()}::timestamptz
      window w as (partition by page_id, device order by captured_at)
    ) t
    where error_message is not null and has_previous
    order by captured_ms
  `);

  return rows.map((row) => ({
    pageId: Number(row.page_id),
    capturedMs: Number(row.captured_ms),
    device: row.device,
    errorMessage: row.error_message,
    previousWorked: row.previous_worked,
  }));
}

export type LatestMobileCwvRow = {
  pageId: number;
  capturedAt: string;
  lcp: number | null;
  inp: number | null;
  cls: number | null;
};

/**
 * The newest mobile run with at least one metric per page (failed runs carry
 * none), for the given pages, in one statement.
 */
export async function latestMobileByPageIds(
  projectId: number,
  pageIds: number[],
  now: Date = new Date(),
): Promise<LatestMobileCwvRow[]> {
  if (pageIds.length === 0) return [];

  const rows = await db.execute(sql`
    SELECT DISTINCT ON (page_id)
      page_id AS "pageId",
      to_char(captured_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "capturedAt",
      lcp, inp, cls
    FROM cwv_runs
    WHERE project_id = ${projectId}
      AND device = 'mobile'
      AND captured_at >= ${recentRunsLowerBound(now).toISOString()}::timestamptz
      AND page_id IN (${sqlList(pageIds)})
      AND (lcp IS NOT NULL OR cls IS NOT NULL)
    ORDER BY page_id, captured_at DESC
  `);

  return (rows as unknown as LatestMobileCwvRow[]).map(hideLabInp);
}

/** The newest successful run of a page for one device. */
export async function findLatestSuccessful(
  projectId: number,
  pageId: number,
  device: string,
): Promise<CwvRunRow | null> {
  const rows = await db
    .select()
    .from(cwvRuns)
    .where(
      and(
        eq(cwvRuns.projectId, projectId),
        eq(cwvRuns.pageId, pageId),
        eq(cwvRuns.device, device),
        isNull(cwvRuns.errorMessage),
      ),
    )
    .orderBy(desc(cwvRuns.capturedAt))
    .limit(1);
  return rows[0] ? hideLabInp(rows[0]) : null;
}

/** The newest failed run of a page for one device. */
export async function findLatestFailed(
  projectId: number,
  pageId: number,
  device: string,
): Promise<CwvRunRow | null> {
  const rows = await db
    .select()
    .from(cwvRuns)
    .where(
      and(
        eq(cwvRuns.projectId, projectId),
        eq(cwvRuns.pageId, pageId),
        eq(cwvRuns.device, device),
        sql`${cwvRuns.errorMessage} is not null`,
      ),
    )
    .orderBy(desc(cwvRuns.capturedAt))
    .limit(1);
  return rows[0] ?? null;
}

/** A page's latest runs of one device, failed ones included, newest first. */
export async function listRecentForPageDevice(
  projectId: number,
  pageId: number,
  device: string,
  limit: number,
): Promise<CwvRunRow[]> {
  const rows = await db
    .select()
    .from(cwvRuns)
    .where(
      and(
        eq(cwvRuns.projectId, projectId),
        eq(cwvRuns.pageId, pageId),
        eq(cwvRuns.device, device),
      ),
    )
    .orderBy(desc(cwvRuns.capturedAt))
    .limit(limit);
  return rows.map(hideLabInp);
}

/**
 * Of these pages, the ones without a successful run for the device since
 * `since`: those are due for a measurement.
 *
 * Reads the project's measured pages and filters the given ones here, so the
 * query has the same few parameters however many pages are asked about (one
 * parameter per page fails above about 65,000).
 */
export async function pageIdsWithoutSuccessSince(
  projectId: number,
  pageIds: number[],
  device: string,
  since: Date,
): Promise<number[]> {
  if (pageIds.length === 0) return [];
  const measured = await db
    .selectDistinct({ pageId: cwvRuns.pageId })
    .from(cwvRuns)
    .where(
      and(
        eq(cwvRuns.projectId, projectId),
        eq(cwvRuns.device, device),
        isNull(cwvRuns.errorMessage),
        gte(cwvRuns.capturedAt, since),
      ),
    );
  const done = new Set(measured.map((row) => row.pageId));
  return pageIds.filter((id) => !done.has(id));
}

/** Runs of a project for a device since `since`, failed ones included. */
export async function countRunsSince(
  projectId: number,
  device: string,
  since: Date,
): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(cwvRuns)
    .where(
      and(
        eq(cwvRuns.projectId, projectId),
        eq(cwvRuns.device, device),
        gte(cwvRuns.capturedAt, since),
      ),
    );
  return rows[0]?.count ?? 0;
}
