import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { serpMeasurements } from "#server/db/schema.postgres";
import { viewerSerpDepth } from "#server/repositories/account-quota.repo";
import { pagesForDepth } from "~~/shared/utils/serp-measurement";
import { visibleTo } from "#server/repositories/serp-day-withheld.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as serpTaskLogRepo from "#server/repositories/serp-task-log.repo";

export type SerpMeasurementRow = typeof serpMeasurements.$inferSelect;
export type NewSerpMeasurementRow = typeof serpMeasurements.$inferInsert;

type Executor = Omit<typeof db, "$client">;

/**
 * An existing row is only replaced by an outcome that is at least as good:
 * ok > partial > failed/empty > unknown_legacy. A late "task never arrived"
 * row must never overwrite a real measurement, while a real result arriving
 * after a provisional failure row must.
 */
const STATUS_RANK = (column: string) =>
  sql.raw(
    `CASE ${column} WHEN 'ok' THEN 3 WHEN 'partial' THEN 2 WHEN 'unknown_legacy' THEN 0 ELSE 1 END`,
  );

/**
 * Whether the row was written; false when the stored outcome is better.
 *
 * `retry_count` is the exception: it counts paid tasks, not the outcome, so it
 * is kept from the rejected row too and never goes down. Dropping it there
 * would let every further bad answer schedule another retry.
 */
async function upsertMeasurement(
  row: NewSerpMeasurementRow,
  executor: Executor,
): Promise<boolean> {
  const written = await executor
    .insert(serpMeasurements)
    .values(row)
    .onConflictDoUpdate({
      target: [serpMeasurements.serpKeywordId, serpMeasurements.date],
      set: {
        status: row.status,
        depthRequested: row.depthRequested,
        depthFetched: row.depthFetched ?? null,
        pagesRequested: row.pagesRequested,
        pagesOk: row.pagesOk,
        failedPages: row.failedPages ?? [],
        provider: row.provider,
        providerTaskId: row.providerTaskId ?? null,
        errorCode: row.errorCode ?? null,
        errorMessage: row.errorMessage ?? null,
        retryCount: sql`GREATEST(${serpMeasurements.retryCount}, excluded.retry_count)`,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
        serpFeatures: row.serpFeatures ?? null,
        restoredFromWeb: row.restoredFromWeb ?? false,
      },
      setWhere: sql`${STATUS_RANK("excluded.status")} >= ${STATUS_RANK(
        '"serp_measurements"."status"',
      )}`,
    })
    .returning({ id: serpMeasurements.id });
  if (written.length > 0) return true;
  await executor
    .update(serpMeasurements)
    .set({
      retryCount: sql`GREATEST(${serpMeasurements.retryCount}, ${row.retryCount ?? 0})`,
    })
    .where(
      and(
        eq(serpMeasurements.serpKeywordId, row.serpKeywordId),
        eq(serpMeasurements.date, row.date),
      ),
    );
  return false;
}

/**
 * Persist an imported SERP result AND its measurement diagnostics in one
 * transaction: the ranking row (when there is one to write), the measurement
 * row, the task-log retrieval mark and `last_measured_at`. A crash between
 * them would otherwise leave a ranking row whose measurement says nothing —
 * read as `unknown_legacy` — or the reverse.
 *
 * The ranking row follows the measurement: when the day already holds a better
 * outcome, neither is replaced, so a `partial` crawl cannot swap out the SERP
 * of an `ok` one. The task is closed either way.
 *
 * The transaction opens here because services may not import `#server/db`
 * (same arrangement as `annotation.repo.ts` `createWithLinks`).
 */
export async function recordMeasuredResult(input: {
  ranking: serpRankingRepo.UpsertRankingInput | null;
  /**
   * The own positions of the ranking, one per domain tracking the unit. Stored
   * with it, so a stored day never lacks them: a crash between the two would
   * only make readers compute that day from its items.
   */
  ownPositions?: readonly serpOwnPositionRepo.NewOwnPosition[];
  measurement: NewSerpMeasurementRow;
  providerTaskId: string | null;
  measuredAt: Date;
  /** The cost the retrieved result reported; null keeps the posted cost. */
  costUsd?: number | null;
}): Promise<void> {
  await db.transaction(async (tx) => {
    const accepted = await upsertMeasurement(input.measurement, tx);
    if (accepted && input.ranking) {
      await serpRankingRepo.upsertRanking(input.ranking, tx);
      await serpOwnPositionRepo.upsertMany(input.ownPositions ?? [], tx);
    }
    await serpKeywordRepo.updateLastMeasuredAt(
      input.measurement.serpKeywordId,
      input.measuredAt,
      tx,
    );
    if (input.providerTaskId) {
      await serpTaskLogRepo.markRetrieved(
        input.providerTaskId,
        tx,
        input.costUsd ?? null,
      );
    }
  });
}

/**
 * Record an outcome without a stored SERP (failed / empty / never arrived).
 * The task-log row is closed when there is one, so the in-flight dedup does
 * not keep the unit blocked.
 */
export async function recordFailedResult(input: {
  measurement: NewSerpMeasurementRow;
  providerTaskId: string | null;
  /** The cost the retrieved result reported; null keeps the posted cost. */
  costUsd?: number | null;
}): Promise<void> {
  await db.transaction(async (tx) => {
    await upsertMeasurement(input.measurement, tx);
    if (input.providerTaskId) {
      await serpTaskLogRepo.markRetrieved(
        input.providerTaskId,
        tx,
        input.costUsd ?? null,
      );
    }
  });
}

export async function findByUnitDate(
  serpKeywordId: number,
  date: string,
): Promise<SerpMeasurementRow | null> {
  const rows = await db
    .select()
    .from(serpMeasurements)
    .where(
      and(
        eq(serpMeasurements.serpKeywordId, serpKeywordId),
        eq(serpMeasurements.date, date),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export type SerpMeasurementDayStatus = Pick<
  SerpMeasurementRow,
  "serpKeywordId" | "status" | "depthRequested" | "failedPages"
>;

/**
 * Outcome and requested depth of a set of units on a single UTC day.
 * Hits the `(serp_keyword_id, date)` unique index directly.
 */
export async function listByUnitsOnDate(
  serpKeywordIds: readonly number[],
  date: string,
): Promise<SerpMeasurementDayStatus[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select({
      serpKeywordId: serpMeasurements.serpKeywordId,
      status: serpMeasurements.status,
      depthRequested: serpMeasurements.depthRequested,
      failedPages: serpMeasurements.failedPages,
    })
    .from(serpMeasurements)
    .where(
      and(
        inArray(serpMeasurements.serpKeywordId, [...serpKeywordIds]),
        eq(serpMeasurements.date, date),
      ),
    );
}

/** Measurements for a set of units in `[from, to]` (inclusive), oldest first. */
export async function listByUnitsInRange(
  serpKeywordIds: number[],
  from: string,
  to: string,
  visibleToProject?: number,
): Promise<SerpMeasurementRow[]> {
  if (serpKeywordIds.length === 0) return [];
  const rows = await db
    .select()
    .from(serpMeasurements)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpMeasurements.serpKeywordId,
          serpMeasurements.date,
        ),
        inArray(serpMeasurements.serpKeywordId, serpKeywordIds),
        gte(serpMeasurements.date, from),
        lte(serpMeasurements.date, to),
      ),
    )
    .orderBy(asc(serpMeasurements.date), asc(serpMeasurements.serpKeywordId));
  if (visibleToProject === undefined || rows.length === 0) return rows;
  const depth = await viewerSerpDepth(visibleToProject);
  return rows.map((row) => cutMeasurement(row, depth));
}

/**
 * A measurement as a project of `depth` sees it (RANKH-106): the fetched depth
 * and pages end there. A page that failed below it does not make the day
 * `partial` for this project.
 */
function cutMeasurement(
  row: SerpMeasurementRow,
  depth: number,
): SerpMeasurementRow {
  if (row.depthRequested <= depth) return row;
  const pagesRequested = Math.min(row.pagesRequested, pagesForDepth(depth));
  const failedPages = (row.failedPages ?? []).filter(
    (page) => page <= pagesRequested,
  );
  const depthFetched =
    row.depthFetched === null ? null : Math.min(row.depthFetched, depth);
  return {
    ...row,
    status:
      row.status === "partial" &&
      failedPages.length === 0 &&
      depthFetched !== null &&
      depthFetched >= depth
        ? "ok"
        : row.status,
    depthRequested: depth,
    depthFetched,
    pagesRequested,
    pagesOk: Math.min(row.pagesOk, pagesRequested),
    failedPages,
  };
}

/**
 * Newest finish time (epoch ms) of the units' measurements on `date`, 0 for
 * none. A retry of a failed or partial measurement moves it without adding a
 * ranking.
 */
export async function latestFinishedAtOn(
  serpKeywordIds: number[],
  date: string,
): Promise<number> {
  if (serpKeywordIds.length === 0) return 0;
  const [row] = await db
    .select({ at: sql<Date | null>`max(${serpMeasurements.finishedAt})` })
    .from(serpMeasurements)
    .where(
      and(
        inArray(serpMeasurements.serpKeywordId, serpKeywordIds),
        eq(serpMeasurements.date, date),
      ),
    );
  return row?.at ? new Date(row.at).getTime() : 0;
}

export type UnitLackingRow = {
  id: number;
  fetchFrequency: string;
  /** Newest measurement/ranking date strictly before the checked day. */
  lastRowDate: string | null;
  /** Whether the day after has a ranking or a measurement that is not a placeholder. */
  measuredNextDay: boolean;
};

/**
 * Measurable units created before the end of `date` that have neither a
 * measurement nor a ranking row on `date`, with the newest earlier row date so
 * the caller can tell whether the unit was due that day at all (medium/low
 * units are legitimately measured only weekly / monthly). `fetchFrequency` is
 * the cadence the unit had on `date`, not today's.
 *
 * Measurable: not admin-paused and tracked actively since BEFORE `date`
 * (midnight UTC). A unit with only paused trackings gets no placeholder, and
 * neither does the day a tracking was reactivated: the 04:00 run of that day did
 * not know it yet, and the days of the pause were never due.
 */
export async function listActiveUnitsLackingRowOn(
  date: string,
): Promise<UnitLackingRow[]> {
  const rows = await db.execute<{
    id: number;
    fetch_frequency: string;
    last_row_date: string | null;
    measured_next_day: boolean;
  }>(sql`
    SELECT k.id,
      -- the cadence in force at the start of the day, see serpFetchFrequencyOn
      COALESCE(
        (SELECT c.previous_frequency FROM serp_keyword_frequency_changes c
          WHERE c.serp_keyword_id = k.id
            AND c.changed_at >= (${date}::date)::timestamp AT TIME ZONE 'UTC'
          ORDER BY c.changed_at, c.id LIMIT 1),
        k.fetch_frequency) AS fetch_frequency,
      GREATEST(
        (SELECT max(m.date) FROM serp_measurements m
          WHERE m.serp_keyword_id = k.id AND m.date < ${date}::date
            -- a placeholder "run never happened" row says nothing about when
            -- the unit was last really due
            AND NOT (m.status = 'failed' AND m.provider_task_id IS NULL)),
        (SELECT max(r.date) FROM serp_rankings r
          WHERE r.serp_keyword_id = k.id AND r.date < ${date}::date)
      )::text AS last_row_date,
      (EXISTS (SELECT 1 FROM serp_rankings r
          WHERE r.serp_keyword_id = k.id AND r.date = ${date}::date + 1)
        OR EXISTS (SELECT 1 FROM serp_measurements m
          WHERE m.serp_keyword_id = k.id AND m.date = ${date}::date + 1
            AND NOT (m.status = 'failed' AND m.provider_task_id IS NULL))
      ) AS measured_next_day
    FROM serp_keywords k
    WHERE k.active
      AND EXISTS (SELECT 1 FROM tracked_keywords t
        WHERE t.serp_keyword_id = k.id AND t.active
          AND t.activated_at < (${date}::date)::timestamp AT TIME ZONE 'UTC')
      AND k.created_at < (${date}::date + 1)
      AND NOT EXISTS (SELECT 1 FROM serp_measurements m
        WHERE m.serp_keyword_id = k.id AND m.date = ${date}::date)
      AND NOT EXISTS (SELECT 1 FROM serp_rankings r
        WHERE r.serp_keyword_id = k.id AND r.date = ${date}::date)
  `);
  return rows.map((row) => ({
    id: Number(row.id),
    fetchFrequency: row.fetch_frequency,
    lastRowDate: row.last_row_date,
    measuredNextDay: row.measured_next_day === true,
  }));
}

/** Insert "measurement did not happen" rows; an existing row always wins. */
export async function insertIgnoringDuplicates(
  rows: NewSerpMeasurementRow[],
): Promise<number> {
  if (rows.length === 0) return 0;
  const inserted = await db
    .insert(serpMeasurements)
    .values(rows)
    .onConflictDoNothing({
      target: [serpMeasurements.serpKeywordId, serpMeasurements.date],
    })
    .returning({ id: serpMeasurements.id });
  return inserted.length;
}

/** Whether the day's measurement was restored from Google's Web mode; false when there is no measurement row. */
export async function findRestoredFromWeb(
  serpKeywordId: number,
  date: string,
): Promise<boolean> {
  const rows = await db
    .select({ restoredFromWeb: serpMeasurements.restoredFromWeb })
    .from(serpMeasurements)
    .where(
      and(
        eq(serpMeasurements.serpKeywordId, serpKeywordId),
        eq(serpMeasurements.date, date),
      ),
    )
    .limit(1);
  return rows[0]?.restoredFromWeb ?? false;
}
