import { and, asc, desc, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  cwvRuns,
  gscDaily,
  gscDailyCountry,
  projectGscProperties,
} from "#server/db/schema.postgres";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import { toOptionalInt } from "#server/repositories/cwv-run.repo";

/**
 * Upsert helpers below are moved verbatim from the identical
 * `db.insert(...).onConflictDoUpdate(...)` blocks duplicated across
 * server/workers/processors/gsc-incremental.ts (unchunked, one call per GSC
 * API page) and gsc-backfill.ts (one call per `chunkRowsForInsert` chunk —
 * see server/services/gsc/level-upsert.ts, which both processors now share).
 * The `EXCLUDED.*` conflict-update columns and the conflict targets are
 * unchanged from the original inline calls.
 */

export type DailyUpsertRow = typeof gscDaily.$inferInsert;
export type DailyCountryUpsertRow = typeof gscDailyCountry.$inferInsert;

export async function upsertDailyRows(rows: DailyUpsertRow[]): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(gscDaily)
    .values(rows)
    .onConflictDoUpdate({
      target: [gscDaily.projectGscPropertyId, gscDaily.date],
      set: {
        clicks: sql.raw(`EXCLUDED.clicks`),
        impressions: sql.raw(`EXCLUDED.impressions`),
        ctr: sql.raw(`EXCLUDED.ctr`),
        position: sql.raw(`EXCLUDED.position`),
      },
    })
    .execute();
}

export async function upsertDailyCountryRows(
  rows: DailyCountryUpsertRow[],
): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(gscDailyCountry)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        gscDailyCountry.projectGscPropertyId,
        gscDailyCountry.date,
        gscDailyCountry.country,
      ],
      set: {
        clicks: sql.raw(`EXCLUDED.clicks`),
        impressions: sql.raw(`EXCLUDED.impressions`),
        ctr: sql.raw(`EXCLUDED.ctr`),
        position: sql.raw(`EXCLUDED.position`),
      },
    })
    .execute();
}

export type LatestFetchedRow = {
  projectId: number;
  lastFetchedAt: Date | null;
};

export type ProjectMetricsTotalsRow = {
  projectId: number;
  clicks: number;
  impressions: number;
  positionTotal: number;
  positionCount: number;
};

/**
 * Earliest `gsc_daily.date` synced for a project — `null` when the project
 * has no synced rows at all (or no GSC properties). Moved from an inline
 * query in server/api/projects/[cuid]/annotations.get.ts (sub-project 3,
 * Task 4); that endpoint's `dataStartDate` field is unrelated to the
 * annotation date-range filter and is computed independent of it, same as
 * before.
 *
 * Deliberately NOT given a `subtractDaysIso`-style lower bound like this
 * file's other hypertable reads: the entire point of this function is to
 * find the earliest date, so a floor would just change what "earliest"
 * means rather than bound a scan — the 90-day convention used elsewhere in
 * this codebase does not apply here.
 *
 * Instead this is resolved as two queries rather than the original single
 * `MIN(gsc_daily.date)` joined through `project_gsc_properties`: that JOIN
 * blocks Postgres's index-only-scan MIN optimization on
 * `gsc_daily_unique(project_gsc_property_id, date)` (the planner can't push
 * the join condition into an index-only scan the way it can a plain
 * `WHERE ... IN (...)`), forcing a full Append-scan of every chunk instead.
 * Resolving the project's property ids first, then doing
 * `ORDER BY date ASC LIMIT 1` restricted to those ids, lets the planner use
 * that index directly — same answer, no full-hypertable scan.
 */
export async function coverageStartDate(
  projectId: number,
): Promise<string | null> {
  const propertyIds =
    await gscPropertyRepo.idsByProjectAndOptionalPropertyId(projectId);
  if (propertyIds.length === 0) return null;

  const [row] = await db
    .select({ date: gscDaily.date })
    .from(gscDaily)
    .where(inArray(gscDaily.projectGscPropertyId, propertyIds))
    .orderBy(asc(gscDaily.date))
    .limit(1);

  return row?.date ?? null;
}

/**
 * Newest `fetched_at` per project among `gsc_daily` rows for the given
 * properties, joined via `project_gsc_properties`.
 *
 * `sinceIsoDate` is a mandatory lower bound on `gsc_daily.date`, NOT an
 * optimization to drop later. `gsc_daily` is a TimescaleDB hypertable chunked
 * by `date`; an unbounded `MAX(fetched_at)` Append-scans every chunk since
 * the project's first sync, and that scan pattern is what transiently fails
 * with `53200 out_of_memory` (see server/utils/date-window.ts). Callers pass
 * a bound produced by `subtractDaysIso`.
 *
 * Same timezone hazard as sync-job.repo.ts: `MAX(${gscDaily.fetchedAt})`
 * returns a naive `timestamp without time zone` STRING over the wire, which
 * `new Date(...)` would parse in host-local time and disagree with the typed
 * `project_gsc_properties.last_sync_at` column (parsed as UTC). Routing the
 * aggregate through `.mapWith(gscDaily.fetchedAt)` reuses Drizzle's own
 * `PgTimestamp#mapFromDriverValue` decoder for that column, so the aggregate
 * and the typed column always describe the same instant.
 */
export async function latestFetchedAtByPropertyIds(
  propertyIds: number[],
  sinceIsoDate: string,
): Promise<LatestFetchedRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select({
      projectId: sql<number>`${projectGscProperties.projectId}`.as("projectId"),
      lastFetchedAt: sql<Date | null>`MAX(${gscDaily.fetchedAt})`
        .mapWith(gscDaily.fetchedAt)
        .as("lastFetchedAt"),
    })
    .from(gscDaily)
    .innerJoin(
      projectGscProperties,
      eq(projectGscProperties.id, gscDaily.projectGscPropertyId),
    )
    .where(
      and(
        inArray(projectGscProperties.id, propertyIds),
        gte(gscDaily.date, sinceIsoDate),
      ),
    )
    .groupBy(sql`${projectGscProperties.projectId}`);
}

/**
 * Per-project totals (clicks, impressions, summed position + row count) over
 * `gsc_daily` rows for the given properties, bounded by `sinceIsoDate` for the
 * same hypertable-chunk-scan reason as `latestFetchedAtByPropertyIds`.
 *
 * `SUM(${gscDaily.clicks})` / `SUM(${gscDaily.impressions})` come back over
 * the wire as bigint, which postgres-js maps to a STRING, not a number. That
 * used to be passed through unchanged, so GET /api/projects returned
 * `clicks: "100"` for a project with data and `clicks: 0` for one without —
 * the same field, two types, decided by whether any rows existed. Frontend
 * arithmetic on it concatenated instead of adding, and the union type made
 * that a silent runtime bug rather than a compile error.
 *
 * `.mapWith(Number)` normalizes both to numbers here, at the boundary where
 * the driver's representation is the only thing that is wrong. It is safe
 * for the magnitudes involved: a click count that exceeded
 * `Number.MAX_SAFE_INTEGER` would be a far larger problem than its type.
 * (Spec 6.3 finding 1 — a sanctioned re-record; the committed snapshot for
 * that endpoint was updated with it.)
 */
export async function sumMetricsByPropertyIds(
  propertyIds: number[],
  sinceIsoDate: string,
): Promise<ProjectMetricsTotalsRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select({
      projectId: sql<number>`${projectGscProperties.projectId}`.as("projectId"),
      clicks: sql<number>`COALESCE(SUM(${gscDaily.clicks}), 0)`.mapWith(Number),
      impressions:
        sql<number>`COALESCE(SUM(${gscDaily.impressions}), 0)`.mapWith(Number),
      positionTotal: sql<number>`COALESCE(SUM(${gscDaily.position}), 0)`,
      positionCount: sql<number>`COUNT(*)`,
    })
    .from(gscDaily)
    .innerJoin(
      projectGscProperties,
      eq(projectGscProperties.id, gscDaily.projectGscPropertyId),
    )
    .where(
      and(
        inArray(projectGscProperties.id, propertyIds),
        gte(gscDaily.date, sinceIsoDate),
      ),
    )
    .groupBy(sql`${projectGscProperties.projectId}`);
}

export type DailyAggregateRow = {
  date: string | Date;
  clicks: unknown;
  impressions: unknown;
  positionSum: unknown;
  positionCount: unknown;
};

// Moved from server/api/projects/[cuid]/overview.get.ts unchanged. This is
// the "reactive chunking" path: try the full range first (fast path for
// windows that fit in one Append-scan), and only pay the per-chunk overhead
// when Postgres actually reports 53200 out_of_memory. Do not change the
// constant or pre-emptively chunk every call — that was a deliberate
// trade-off in the original endpoint.
const DAILY_METRIC_QUERY_CHUNK_DAYS = 31;

/**
 * Detects Postgres `53200` (`out_of_memory`) errors even when Drizzle or
 * postgres-js wraps the underlying driver error in one or more `.cause`
 * layers. Walks the `.cause` chain with cycle protection.
 */
export function isPostgresOutOfMemoryError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const candidate = current as {
      code?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    if (candidate.code === "53200") return true;
    if (
      typeof candidate.message === "string" &&
      /\bout[_ ]of[_ ]memory\b/i.test(candidate.message)
    ) {
      return true;
    }
    current = candidate.cause;
  }
  return false;
}

function addIsoDays(dateIso: string, days: number): string {
  const date = new Date(`${dateIso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function splitDateRangeIntoChunks(
  startDate: string,
  endDate: string,
  chunkDays: number,
): Array<{ start: string; end: string }> {
  if (!startDate || !endDate) return [{ start: startDate, end: endDate }];
  if (chunkDays <= 0) return [{ start: startDate, end: endDate }];

  const ranges: Array<{ start: string; end: string }> = [];
  let currentStart = startDate;
  while (currentStart <= endDate) {
    const candidateEnd = addIsoDays(currentStart, chunkDays - 1);
    const rangeEnd = candidateEnd <= endDate ? candidateEnd : endDate;
    ranges.push({ start: currentStart, end: rangeEnd });
    if (rangeEnd === endDate) break;
    currentStart = addIsoDays(rangeEnd, 1);
  }
  return ranges;
}

async function runDailyAggregateQuery(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<DailyAggregateRow[]> {
  if (country === "all") {
    return (await db
      .select({
        date: sql<string>`${gscDaily.date}`.as("date"),
        clicks: sql`COALESCE(SUM(${gscDaily.clicks}), 0)`,
        impressions: sql`COALESCE(SUM(${gscDaily.impressions}), 0)`,
        positionSum: sql`COALESCE(SUM(${gscDaily.position}), 0)`,
        positionCount: sql`COUNT(*)`,
      })
      .from(gscDaily)
      .where(
        and(
          inArray(gscDaily.projectGscPropertyId, propertyIds),
          gte(gscDaily.date, startDate),
          lte(gscDaily.date, endDate),
        ),
      )
      .groupBy(sql`date`)
      .orderBy(sql`date`)
      .execute()) as DailyAggregateRow[];
  }

  return (await db
    .select({
      date: sql<string>`${gscDailyCountry.date}`.as("date"),
      clicks: sql`COALESCE(SUM(${gscDailyCountry.clicks}), 0)`,
      impressions: sql`COALESCE(SUM(${gscDailyCountry.impressions}), 0)`,
      positionSum: sql`COALESCE(SUM(${gscDailyCountry.position}), 0)`,
      positionCount: sql`COUNT(*)`,
    })
    .from(gscDailyCountry)
    .where(
      and(
        inArray(gscDailyCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyCountry.date, startDate),
        lte(gscDailyCountry.date, endDate),
        eq(gscDailyCountry.country, country),
      ),
    )
    .groupBy(sql`date`)
    .orderBy(sql`date`)
    .execute()) as DailyAggregateRow[];
}

/**
 * Daily clicks/impressions/position totals for `gsc_daily`
 * (`country === "all"`) or `gsc_daily_country` (specific country), grouped by
 * date, ordered by date. Consumed by
 * server/api/projects/[cuid]/overview.get.ts's trend + KPI totals.
 *
 * `startDate`/`endDate` are mandatory SQL bounds, not optional — see the
 * module-level rationale on `latestFetchedAtByPropertyIds`.
 *
 * Preserves the endpoint's reactive chunk-and-retry behavior verbatim: on a
 * wide window the initial single Append-scan can exhaust backend memory and
 * fail with SQLSTATE 53200. Only on that specific error do we split the range
 * into `DAILY_METRIC_QUERY_CHUNK_DAYS`-day chunks and re-run sequentially,
 * concatenating the per-chunk rows. Any other error propagates unchanged.
 */
export async function dailyAggregateByDateRangeChunked(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<DailyAggregateRow[]> {
  if (propertyIds.length === 0) return [];

  try {
    return await runDailyAggregateQuery(
      propertyIds,
      startDate,
      endDate,
      country,
    );
  } catch (error) {
    if (!isPostgresOutOfMemoryError(error)) {
      throw error;
    }

    const chunks = splitDateRangeIntoChunks(
      startDate,
      endDate,
      DAILY_METRIC_QUERY_CHUNK_DAYS,
    );
    const rows: DailyAggregateRow[] = [];
    for (const range of chunks) {
      rows.push(
        ...(await runDailyAggregateQuery(
          propertyIds,
          range.start,
          range.end,
          country,
        )),
      );
    }
    return rows;
  }
}

export type RawDailyMetricRow = {
  date: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): raw (non-aggregated)
 * `gsc_daily` rows for one property within an inclusive date range — moved
 * verbatim (same projection, same `and(eq, gte, lte)` predicate) from
 * server/workers/processors/gsc-freshness-probe.ts's
 * `defaultLoadLocalDailyRows`. That caller applies its own
 * `normalizeDateValue` mapping to the returned `date` afterward; this
 * function returns the raw driver values unmapped, same as the original
 * inline query did.
 */
export async function rawDailyMetricRowsByPropertyAndDateRange(
  projectGscPropertyId: number,
  startDate: string,
  endDate: string,
): Promise<RawDailyMetricRow[]> {
  return db
    .select({
      date: gscDaily.date,
      clicks: gscDaily.clicks,
      impressions: gscDaily.impressions,
      ctr: gscDaily.ctr,
      position: gscDaily.position,
    })
    .from(gscDaily)
    .where(
      and(
        eq(gscDaily.projectGscPropertyId, projectGscPropertyId),
        gte(gscDaily.date, startDate),
        lte(gscDaily.date, endDate),
      ),
    )
    .execute();
}

export type WeightedDailyMetricsRow = {
  date: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
};

/**
 * Daily clicks/impressions/weighted-average-position for `gsc_daily`
 * (`country === "all"`) or `gsc_daily_country`, grouped by date. Consumed by
 * server/api/projects/[cuid]/performance/daily-details.get.ts for both the
 * selected day (`startDate === endDate`) and the 7-day baseline window —
 * both callers pass an inclusive `[startDate, endDate]` bound, so a
 * single-day lookup is just a one-day-wide range.
 *
 * Unlike `dailyAggregateByDateRangeChunked`, this is never called with a
 * multi-week range in the current endpoints (selected day, or a fixed
 * 7-day baseline), so it does not need the chunk-and-retry wrapper — adding
 * one here without a caller that needs it would be exactly the kind of
 * invented generality this layer avoids. If a future caller needs a wide
 * range, route it through `dailyAggregateByDateRangeChunked` instead or add
 * chunking here explicitly.
 */
export async function dailyMetricsByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<WeightedDailyMetricsRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        date: sql<string>`${gscDaily.date}`,
        clicks: sql<number>`COALESCE(SUM(${gscDaily.clicks}), 0)`,
        impressions: sql<number>`COALESCE(SUM(${gscDaily.impressions}), 0)`,
        position: sql<number>`
          SUM(${gscDaily.position} * CASE WHEN ${gscDaily.impressions} > 0 THEN ${gscDaily.impressions} ELSE 1 END) * 1.0 /
          NULLIF(SUM(CASE WHEN ${gscDaily.impressions} > 0 THEN ${gscDaily.impressions} ELSE 1 END), 0)
        `,
      })
      .from(gscDaily)
      .where(
        and(
          inArray(gscDaily.projectGscPropertyId, propertyIds),
          gte(gscDaily.date, startDate),
          lte(gscDaily.date, endDate),
        ),
      )
      .groupBy(sql`${gscDaily.date}`)
      .execute()) as WeightedDailyMetricsRow[];
  }

  return (await db
    .select({
      date: sql<string>`${gscDailyCountry.date}`,
      clicks: sql<number>`COALESCE(SUM(${gscDailyCountry.clicks}), 0)`,
      impressions: sql<number>`COALESCE(SUM(${gscDailyCountry.impressions}), 0)`,
      position: sql<number>`
        SUM(${gscDailyCountry.position} * CASE WHEN ${gscDailyCountry.impressions} > 0 THEN ${gscDailyCountry.impressions} ELSE 1 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyCountry.impressions} > 0 THEN ${gscDailyCountry.impressions} ELSE 1 END), 0)
      `,
    })
    .from(gscDailyCountry)
    .where(
      and(
        inArray(gscDailyCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyCountry.date, startDate),
        lte(gscDailyCountry.date, endDate),
        eq(gscDailyCountry.country, country),
      ),
    )
    .groupBy(sql`${gscDailyCountry.date}`)
    .execute()) as WeightedDailyMetricsRow[];
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer). Both functions below
 * back server/workers/processors/t2-derive.ts and are moved verbatim
 * (query shape unchanged) from its `calculateProjectAggregates` and
 * `calculateVs30dAgoDeltas` helpers.
 */

export type ProjectWindowAggregateRow = {
  totalClicks: number;
  totalImpressions: number;
  avgCtr: number;
  avgPosition: number;
  dayCount: number;
};

/**
 * Summed clicks/impressions and averaged ctr/position from `gsc_daily`,
 * joined to `project_gsc_properties` by `projectId` directly (t2-derive
 * has no property-id list of its own the way the overview endpoints do),
 * over `[startDate, endDate]` (both inclusive, date-only strings). Moved
 * verbatim from `calculateProjectAggregates`.
 */
export async function projectWindowAggregate(
  projectId: number,
  startDate: string,
  endDate: string,
): Promise<ProjectWindowAggregateRow> {
  const result = await db
    .select({
      totalClicks: sql<number>`COALESCE(SUM(${gscDaily.clicks}), 0)`.mapWith(
        Number,
      ),
      totalImpressions:
        sql<number>`COALESCE(SUM(${gscDaily.impressions}), 0)`.mapWith(Number),
      avgCtr: sql<number>`COALESCE(AVG(${gscDaily.ctr}), 0)`.mapWith(Number),
      avgPosition: sql<number>`COALESCE(AVG(${gscDaily.position}), 0)`.mapWith(
        Number,
      ),
      dayCount: sql<number>`COUNT(DISTINCT ${gscDaily.date})`.mapWith(Number),
    })
    .from(gscDaily)
    .innerJoin(
      projectGscProperties,
      eq(gscDaily.projectGscPropertyId, projectGscProperties.id),
    )
    .where(
      and(
        eq(projectGscProperties.projectId, projectId),
        gte(gscDaily.date, startDate),
        lte(gscDaily.date, endDate),
      ),
    );

  return (
    result[0] || {
      totalClicks: 0,
      totalImpressions: 0,
      avgCtr: 0,
      avgPosition: 0,
      dayCount: 0,
    }
  );
}

export type PriorWindowAggregateRow = {
  totalClicks: number;
  avgCtr: number;
  avgPerformanceScore?: number;
};

/**
 * The "prior window" comparison aggregate from `calculateVs30dAgoDeltas`:
 * summed clicks and averaged ctr from `gsc_daily` (joined to
 * `project_gsc_properties` by `projectId`), left-joined to `cwv_runs` on
 * that same project id with an EXCLUSIVE upper bound
 * (`cwvEndExclusive`) so the two comparison windows in t2-derive.ts do not
 * share a boundary day — see that processor's doc comment for why `lt`
 * replaced `lte` here. `gscStartDate`/`gscEndDate` (date-only strings) bound
 * `gsc_daily.date`; `cwvStart`/`cwvEndExclusive` (Date) bound
 * `cwv_runs.captured_at`.
 */
export async function priorWindowClicksAndCtrWithCwvPerformance(
  projectId: number,
  gscStartDate: string,
  gscEndDate: string,
  cwvStart: Date,
  cwvEndExclusive: Date,
): Promise<PriorWindowAggregateRow> {
  const result = await db
    .select({
      totalClicks: sql<number>`COALESCE(SUM(${gscDaily.clicks}), 0)`.mapWith(
        Number,
      ),
      avgCtr: sql<number>`COALESCE(AVG(${gscDaily.ctr}), 0)`.mapWith(Number),
      avgPerformanceScore:
        sql<number>`COALESCE(AVG(${cwvRuns.performanceScore}), null)`.mapWith(
          toOptionalInt,
        ),
    })
    .from(gscDaily)
    .innerJoin(
      projectGscProperties,
      eq(gscDaily.projectGscPropertyId, projectGscProperties.id),
    )
    .leftJoin(
      cwvRuns,
      and(
        eq(cwvRuns.projectId, projectGscProperties.projectId),
        // Mobile only, like every other reader of the score (RANKH-61).
        eq(cwvRuns.device, "mobile"),
        gte(cwvRuns.capturedAt, cwvStart),
        lt(cwvRuns.capturedAt, cwvEndExclusive),
      ),
    )
    .where(
      and(
        eq(projectGscProperties.projectId, projectId),
        gte(gscDaily.date, gscStartDate),
        lt(gscDaily.date, gscEndDate),
      ),
    );

  return (
    result[0] || {
      totalClicks: 0,
      avgCtr: 0,
      avgPerformanceScore: undefined,
    }
  );
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer). The two functions
 * below back server/workers/processors/unassigned-keyword-derive.ts, moved
 * verbatim (query shape unchanged) from `loadDailyRows`'s `gscDaily` half
 * and `loadCountryRows`'s `gscDailyCountry` half. `endDate` stays optional
 * (an omitted upper bound is genuinely unbounded, matching the original
 * `dateRangePredicates` helper).
 */

export type PropertyDateTotalsRow = {
  projectGscPropertyId: number;
  date: string;
  clicks: number;
  impressions: number;
};

export async function sumByPropertyAndDate(
  propertyIds: number[],
  startDate: string,
  endDate?: string,
): Promise<PropertyDateTotalsRow[]> {
  if (propertyIds.length === 0) return [];

  const predicates = [
    inArray(gscDaily.projectGscPropertyId, propertyIds),
    gte(gscDaily.date, startDate),
  ];
  if (endDate) predicates.push(lte(gscDaily.date, endDate));

  return (await db
    .select({
      projectGscPropertyId: gscDaily.projectGscPropertyId,
      date: gscDaily.date,
      clicks: sql<number>`SUM(${gscDaily.clicks})`,
      impressions: sql<number>`SUM(${gscDaily.impressions})`,
    })
    .from(gscDaily)
    .where(and(...predicates))
    .groupBy(gscDaily.projectGscPropertyId, gscDaily.date)
    .execute()) as PropertyDateTotalsRow[];
}

export type PropertyDateCountryTotalsRow = {
  projectGscPropertyId: number;
  date: string;
  country: string;
  clicks: number;
  impressions: number;
};

export async function sumCountryByPropertyAndDate(
  propertyIds: number[],
  startDate: string,
  endDate?: string,
): Promise<PropertyDateCountryTotalsRow[]> {
  if (propertyIds.length === 0) return [];

  const predicates = [
    inArray(gscDailyCountry.projectGscPropertyId, propertyIds),
    gte(gscDailyCountry.date, startDate),
  ];
  if (endDate) predicates.push(lte(gscDailyCountry.date, endDate));

  return (await db
    .select({
      projectGscPropertyId: gscDailyCountry.projectGscPropertyId,
      date: gscDailyCountry.date,
      country: gscDailyCountry.country,
      clicks: sql<number>`SUM(${gscDailyCountry.clicks})`,
      impressions: sql<number>`SUM(${gscDailyCountry.impressions})`,
    })
    .from(gscDailyCountry)
    .where(and(...predicates))
    .groupBy(
      gscDailyCountry.projectGscPropertyId,
      gscDailyCountry.date,
      gscDailyCountry.country,
    )
    .execute()) as PropertyDateCountryTotalsRow[];
}

/**
 * ADDITIVE (server/utils/project-gsc-sync split): whether any `gsc_daily` row
 * exists for a property — used to decide backfill vs incremental sync on
 * first connect. Moved verbatim from `hasExistingGscData` in
 * server/utils/project-gsc-sync.ts (a `select 1 ... limit 1` existence
 * check, not a count).
 */
export async function existsForProperty(
  projectGscPropertyId: number,
): Promise<boolean> {
  const rows = await db
    .select({ value: sql<number>`1` })
    .from(gscDaily)
    .where(eq(gscDaily.projectGscPropertyId, projectGscPropertyId))
    .limit(1)
    .execute();

  return rows.length > 0;
}

/**
 * Newest `gsc_daily.date` for a project, or null when the project has no GSC
 * rows at all.
 *
 * The weekly ranking mail prints the Search Console period it actually
 * covers, and that period has to end here rather than at "today minus three
 * days": Google's lag is not constant — it is why gsc-freshness-probe runs
 * every three hours — so a computed end date regularly includes a day with no
 * rows and under-reports the week's clicks.
 */
export async function latestDateByProjectId(
  projectId: number,
): Promise<string | null> {
  const rows = await db
    .select({ latestDate: sql<string | null>`MAX(${gscDaily.date})` })
    .from(gscDaily)
    .innerJoin(
      projectGscProperties,
      eq(gscDaily.projectGscPropertyId, projectGscProperties.id),
    )
    .where(eq(projectGscProperties.projectId, projectId))
    .execute();

  return rows[0]?.latestDate ?? null;
}

/**
 * Newest `gsc_daily.date` inside `[startDate, endDate]` for the given
 * properties, or null when there is none.
 *
 * Unlike `latestDateByProjectId` this is bounded by a date range, so the
 * scan touches only the chunks of that range instead of every chunk the
 * project has — the unbounded scan is the pattern server/utils/date-window.ts
 * names as the cause of the `53200 out_of_memory` failures.
 */
export async function latestDateInRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
): Promise<string | null> {
  if (propertyIds.length === 0) return null;

  const rows = await db
    .select({ latestDate: sql<string | null>`MAX(${gscDaily.date})` })
    .from(gscDaily)
    .where(
      and(
        inArray(gscDaily.projectGscPropertyId, propertyIds),
        gte(gscDaily.date, startDate),
        lte(gscDaily.date, endDate),
      ),
    )
    .execute();

  return rows[0]?.latestDate ?? null;
}

/**
 * Newest stored day of the given properties, or null when there is none.
 * Ordered and limited rather than `MAX()`, like `coverageStartDate`, so the
 * planner reads the end of the `(property, date)` index instead of scanning
 * every chunk. A cheap fingerprint of "did the stored data change".
 */
export async function latestDateByPropertyIds(
  propertyIds: number[],
): Promise<string | null> {
  if (propertyIds.length === 0) return null;

  const [row] = await db
    .select({ date: gscDaily.date })
    .from(gscDaily)
    .where(inArray(gscDaily.projectGscPropertyId, propertyIds))
    .orderBy(desc(gscDaily.date))
    .limit(1);

  return row?.date ?? null;
}

/**
 * How much of one day is stored: the row count and the newest fetch time of the
 * given properties on `date`. A same-day re-sync rewrites rows without adding a
 * day, so the newest date alone does not tell it apart. One index range on
 * `(property, date)`.
 */
export async function dayStamp(
  propertyIds: number[],
  date: string,
): Promise<string> {
  if (propertyIds.length === 0) return "";
  const [row] = await db
    .select({
      rows: sql<number>`count(*)::int`,
      fetchedAt: sql<Date | null>`max(${gscDaily.fetchedAt})`,
    })
    .from(gscDaily)
    .where(
      and(
        inArray(gscDaily.projectGscPropertyId, propertyIds),
        eq(gscDaily.date, date),
      ),
    );
  return `${row?.rows ?? 0}:${row?.fetchedAt ? new Date(row.fetchedAt).getTime() : 0}`;
}

export type CountryClicksRow = { country: string; clicks: number };

/**
 * Countries with data in `gsc_daily_country` over the range, most clicks first
 * (RANKH-62 country select). `limit` caps the list.
 */
export async function countriesByClicks(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  limit: number,
): Promise<CountryClicksRow[]> {
  if (propertyIds.length === 0) return [];

  const rows = await db
    .select({
      country: gscDailyCountry.country,
      clicks: sql<number>`SUM(${gscDailyCountry.clicks})::float`,
    })
    .from(gscDailyCountry)
    .where(
      and(
        inArray(gscDailyCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyCountry.date, startDate),
        lte(gscDailyCountry.date, endDate),
      ),
    )
    .groupBy(gscDailyCountry.country)
    .orderBy(
      sql`SUM(${gscDailyCountry.clicks}) DESC`,
      asc(gscDailyCountry.country),
    )
    .limit(limit);

  return rows.map((row) => ({
    country: row.country,
    clicks: Number(row.clicks),
  }));
}
