import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { serpMeasurements } from "#server/db/schema.postgres";
import * as serpMeasurementChainRepo from "#server/repositories/serp-measurement-chain.repo";
import * as serpMeasurementQueryRepo from "#server/repositories/serp-measurement-query.repo";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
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

async function upsertMeasurement(
  row: NewSerpMeasurementRow,
  executor: Executor,
): Promise<void> {
  await executor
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
        retryCount: row.retryCount ?? 0,
        startedAt: row.startedAt,
        finishedAt: row.finishedAt,
        serpFeatures: row.serpFeatures ?? null,
        restoredFromWeb: row.restoredFromWeb ?? false,
      },
      setWhere: sql`${STATUS_RANK("excluded.status")} >= ${STATUS_RANK(
        '"serp_measurements"."status"',
      )}`,
    });
}

/**
 * Persist an imported SERP result AND its measurement diagnostics in one
 * transaction: the ranking row (when there is one to write), the measurement
 * row, the task-log retrieval mark and `last_measured_at`. A crash between
 * them would otherwise leave a ranking row whose measurement says nothing —
 * read as `unknown_legacy` — or the reverse.
 *
 * The transaction opens here because services may not import `#server/db`
 * (same arrangement as `annotation.repo.ts` `createWithLinks`).
 */
export async function recordMeasuredResult(input: {
  ranking: serpRankingRepo.UpsertRankingInput | null;
  measurement: NewSerpMeasurementRow;
  providerTaskId: string | null;
  measuredAt: Date;
}): Promise<void> {
  await db.transaction(async (tx) => {
    if (input.ranking) {
      await serpRankingRepo.upsertRanking(input.ranking, tx);
    }
    await upsertMeasurement(input.measurement, tx);
    await serpKeywordRepo.updateLastMeasuredAt(
      input.measurement.serpKeywordId,
      input.measuredAt,
      tx,
    );
    if (input.providerTaskId) {
      await serpTaskLogRepo.markRetrieved(input.providerTaskId, tx);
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
}): Promise<void> {
  await db.transaction(async (tx) => {
    await upsertMeasurement(input.measurement, tx);
    if (input.providerTaskId) {
      await serpTaskLogRepo.markRetrieved(input.providerTaskId, tx);
    }
  });
}

/**
 * Closes a chain in the caller's transaction (the one holding the chain lock):
 * the measurement of the day if there is one, `last_measured_at`, the chain
 * state, the emptied payloads and every still-open task-log row of the chain.
 * A failure anywhere rolls all of it back, so a chain is never finalized
 * without its measurement or the reverse.
 */
export async function recordChainResult(
  input: {
    chainId: number;
    ranking: serpRankingRepo.UpsertRankingInput | null;
    measurement: NewSerpMeasurementRow | null;
    measuredAt: Date;
    providerTaskIds: string[];
    outcome: string;
    stopReason: string | null;
    finalSeq: number | null;
  },
  executor: Executor,
): Promise<void> {
  if (input.ranking) {
    await serpRankingRepo.upsertRanking(input.ranking, executor);
    await serpKeywordRepo.updateLastMeasuredAt(
      input.ranking.serpKeywordId,
      input.measuredAt,
      executor,
    );
  }
  if (input.measurement) {
    await upsertMeasurement(input.measurement, executor);
  }
  await serpTaskLogRepo.abandonOpenByProviderTaskIds(
    input.providerTaskIds,
    input.measuredAt,
    executor,
  );
  await serpMeasurementQueryRepo.clearPayloads(input.chainId, executor);
  await serpMeasurementChainRepo.markFinalized(
    input.chainId,
    {
      outcome: input.outcome,
      stopReason: input.stopReason,
      finalSeq: input.finalSeq,
      finalizedAt: input.measuredAt,
    },
    executor,
  );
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

/** Units among `serpKeywordIds` that already have a measurement row on `date`. */
export async function listUnitIdsWithRowOn(
  serpKeywordIds: number[],
  date: string,
): Promise<{ serpKeywordId: number }[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select({ serpKeywordId: serpMeasurements.serpKeywordId })
    .from(serpMeasurements)
    .where(
      and(
        inArray(serpMeasurements.serpKeywordId, serpKeywordIds),
        eq(serpMeasurements.date, date),
      ),
    );
}

/** Measurements for a set of units in `[from, to]` (inclusive), oldest first. */
export async function listByUnitsInRange(
  serpKeywordIds: number[],
  from: string,
  to: string,
): Promise<SerpMeasurementRow[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select()
    .from(serpMeasurements)
    .where(
      and(
        inArray(serpMeasurements.serpKeywordId, serpKeywordIds),
        gte(serpMeasurements.date, from),
        lte(serpMeasurements.date, to),
      ),
    )
    .orderBy(asc(serpMeasurements.date), asc(serpMeasurements.serpKeywordId));
}

export type UnitLackingRow = {
  id: number;
  fetchFrequency: string;
  /** Newest measurement/ranking date strictly before the checked day. */
  lastRowDate: string | null;
};

/**
 * Measurable units created before the end of `date` that have neither a
 * measurement nor a ranking row on `date`, with the newest earlier row date so
 * the caller can tell whether the unit was due that day at all (medium/low
 * units are legitimately measured only weekly / monthly).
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
  }>(sql`
    SELECT k.id, k.fetch_frequency,
      GREATEST(
        (SELECT max(m.date) FROM serp_measurements m
          WHERE m.serp_keyword_id = k.id AND m.date < ${date}::date
            -- a placeholder "run never happened" row says nothing about when
            -- the unit was last really due
            AND NOT (m.status = 'failed' AND m.provider_task_id IS NULL)),
        (SELECT max(r.date) FROM serp_rankings r
          WHERE r.serp_keyword_id = k.id AND r.date < ${date}::date)
      )::text AS last_row_date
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
