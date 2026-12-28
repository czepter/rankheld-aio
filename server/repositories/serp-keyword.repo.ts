import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";

import { db } from "#server/db";
import { keywordSearchVolume, serpKeywords } from "#server/db/schema.postgres";
import * as serpKeywordFrequencyChangeRepo from "#server/repositories/serp-keyword-frequency-change.repo";
import { activeTrackingExists } from "#server/repositories/tracked-keyword.repo";
import type { SerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";

export type SerpKeywordRow = typeof serpKeywords.$inferSelect;
export type NewSerpKeywordRow = typeof serpKeywords.$inferInsert;
export type KeywordSearchVolumeRow = typeof keywordSearchVolume.$inferSelect;

/**
 * Insert-or-ignore for the shared technical unit, keyed on the
 * `(normalizedKeyword, locationCode, languageCode, device)` unique index.
 * Returns `undefined` when a unit already exists (caller falls back to
 * `findByUnit`) — matches `findOrCreateSerpKeyword` in
 * server/utils/serp-keywords.ts.
 */
export async function insertIgnoringDuplicate(
  values: NewSerpKeywordRow,
): Promise<{ id: number } | undefined> {
  const rows = await db
    .insert(serpKeywords)
    .values(values)
    .onConflictDoNothing({
      target: [
        serpKeywords.normalizedKeyword,
        serpKeywords.locationCode,
        serpKeywords.languageCode,
        serpKeywords.device,
      ],
    })
    .returning({ id: serpKeywords.id });

  return rows[0];
}

/**
 * The existing technical unit for a `(normalizedKeyword, locationCode,
 * languageCode, device)` triple — the fallback lookup after
 * `insertIgnoringDuplicate` no-ops on a pre-existing row.
 */
export async function findByUnit(
  normalizedKeyword: string,
  locationCode: number,
  languageCode: string,
  device: string,
): Promise<{ id: number } | undefined> {
  const rows = await db
    .select({ id: serpKeywords.id })
    .from(serpKeywords)
    .where(
      and(
        eq(serpKeywords.normalizedKeyword, normalizedKeyword),
        eq(serpKeywords.locationCode, locationCode),
        eq(serpKeywords.languageCode, languageCode),
        eq(serpKeywords.device, device),
      ),
    )
    .limit(1);

  return rows[0];
}

/**
 * A single technical unit by id. Consumed by
 * `getTrackedKeywordDetail`/`getTrackedKeywordHistory`.
 *
 * Returns `null`, not `undefined`, for not-found — matching
 * gsc-connection.repo.ts and page.repo.ts, which is the majority idiom.
 * Two `findById`s with the same name and two different absence sentinels
 * meant the next repository author had to open each file to know which to
 * expect, and `?? null` at the boundary is cheaper than that.
 */
export async function findById(id: number): Promise<SerpKeywordRow | null> {
  const rows = await db
    .select()
    .from(serpKeywords)
    .where(eq(serpKeywords.id, id))
    .limit(1);
  return rows[0] ?? null;
}

/** Technical units for a fixed id set. Consumed by `listTrackedKeywordDtos`. Returns `[]` without querying when `ids` is empty. */
export async function findByIds(ids: number[]): Promise<SerpKeywordRow[]> {
  if (ids.length === 0) return [];
  return db.select().from(serpKeywords).where(inArray(serpKeywords.id, ids));
}

/**
 * Recomputes and persists a technical unit's resolved cadence. Consumed by
 * `recomputeSerpKeywordFrequency`, which computes `fetchFrequency` from the
 * unit's active `tracked_keywords` rows (see tracked-keyword.repo.ts's
 * `listActiveFetchFrequenciesBySerpKeywordId`) and passes the resolved value
 * in here.
 *
 * A real switch is logged with the value it replaced, so past days can be
 * judged by the cadence they had. The row lock makes concurrent callers see
 * each other's value; `no key update` does not block the foreign key locks of
 * new trackings.
 */
export async function updateFetchFrequency(
  id: number,
  fetchFrequency: string,
): Promise<void> {
  await db.transaction(async (tx) => {
    const [unit] = await tx
      .select({ fetchFrequency: serpKeywords.fetchFrequency })
      .from(serpKeywords)
      .where(eq(serpKeywords.id, id))
      .for("no key update");
    if (!unit || unit.fetchFrequency === fetchFrequency) return;

    await tx
      .update(serpKeywords)
      .set({ fetchFrequency })
      .where(eq(serpKeywords.id, id));
    await serpKeywordFrequencyChangeRepo.insert(
      {
        serpKeywordId: id,
        previousFrequency: unit.fetchFrequency,
        fetchFrequency,
      },
      tx,
    );
  });
}

/**
 * Batched sibling of `updateFetchFrequency`: updates resolved cadences for a
 * map of technical units inside a single transaction.
 *
 * Rows are locked in ascending id order (`ORDER BY id ASC FOR NO KEY UPDATE`)
 * so concurrent bulk updates across owners touching overlapping shared
 * `serp_keywords` cannot deadlock. Only units whose cadence actually changed
 * are updated, grouped by target frequency (at most 3 UPDATE statements), and
 * all cadence-switch log entries are inserted in a single batch statement.
 *
 * No-ops without opening a transaction when `updates` is empty.
 */
export async function updateFetchFrequencies(
  updates: ReadonlyMap<number, SerpFetchFrequency>,
): Promise<void> {
  if (updates.size === 0) return;

  const sortedIds = [...updates.keys()].sort((a, b) => a - b);

  await db.transaction(async (tx) => {
    const units = await tx
      .select({
        id: serpKeywords.id,
        fetchFrequency: serpKeywords.fetchFrequency,
      })
      .from(serpKeywords)
      .where(inArray(serpKeywords.id, sortedIds))
      .orderBy(asc(serpKeywords.id))
      .for("no key update");

    const idsByFrequency = new Map<SerpFetchFrequency, number[]>();
    const changes: serpKeywordFrequencyChangeRepo.NewSerpKeywordFrequencyChange[] =
      [];

    for (const unit of units) {
      const next = updates.get(unit.id);
      if (!next || unit.fetchFrequency === next) continue;

      const bucket = idsByFrequency.get(next);
      if (bucket) {
        bucket.push(unit.id);
      } else {
        idsByFrequency.set(next, [unit.id]);
      }

      changes.push({
        serpKeywordId: unit.id,
        previousFrequency: unit.fetchFrequency,
        fetchFrequency: next,
      });
    }

    if (changes.length === 0) return;

    for (const [fetchFrequency, ids] of idsByFrequency) {
      await tx
        .update(serpKeywords)
        .set({ fetchFrequency })
        .where(inArray(serpKeywords.id, ids));
    }

    await serpKeywordFrequencyChangeRepo.insertMany(changes, tx);
  });
}

/** Search-volume row for a single `(normalizedKeyword, locationCode, languageCode)` unit. Consumed by `getTrackedKeywordDetail`. */
export async function findVolumeByUnit(
  normalizedKeyword: string,
  locationCode: number,
  languageCode: string,
): Promise<KeywordSearchVolumeRow | undefined> {
  const rows = await db
    .select()
    .from(keywordSearchVolume)
    .where(
      and(
        eq(keywordSearchVolume.normalizedKeyword, normalizedKeyword),
        eq(keywordSearchVolume.locationCode, locationCode),
        eq(keywordSearchVolume.languageCode, languageCode),
      ),
    )
    .limit(1);

  return rows[0];
}

/** Search-volume rows for a fixed normalized-keyword set. Consumed by `listTrackedKeywordDtos`. Returns `[]` without querying when `normalizedKeywords` is empty. */
export async function findVolumesByNormalizedKeywords(
  normalizedKeywords: string[],
): Promise<KeywordSearchVolumeRow[]> {
  if (normalizedKeywords.length === 0) return [];
  return db
    .select()
    .from(keywordSearchVolume)
    .where(inArray(keywordSearchVolume.normalizedKeyword, normalizedKeywords));
}

export type PendingVolumeUnitRow = {
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
  /** The units behind this keyword/location/language: what a follow-up job names. */
  serpKeywordIds: number[];
};

/**
 * Distinct measurable technical units (not admin-paused and actively tracked by
 * some project) with no `keyword_search_volume` row fetched on or after
 * `freshSince` (defaults to the start of the current UTC calendar month),
 * optionally restricted to a set of serp_keyword ids (the on-add first-fetch
 * path).
 *
 * Scheduled sweeps pass `freshSince` derived from DataForSEO's free
 * `google_ads/status` (`date_update`) so monthly refreshes wait until Google
 * Ads actually publishes the previous month's numbers (mid-month) instead of
 * burning the monthly quota on the 1st against stale data.
 */
export async function selectPendingVolumeUnits(
  serpKeywordIds?: number[],
  freshSince?: Date,
): Promise<PendingVolumeUnitRow[]> {
  const freshnessCondition = freshSince
    ? gte(keywordSearchVolume.fetchedAt, freshSince)
    : sql`${keywordSearchVolume.fetchedAt} >= date_trunc('month', now())`;

  const rows = await db
    .select({
      normalizedKeyword: serpKeywords.normalizedKeyword,
      locationCode: serpKeywords.locationCode,
      languageCode: serpKeywords.languageCode,
      serpKeywordIds: sql<number[]>`array_agg(distinct ${serpKeywords.id})`,
    })
    .from(serpKeywords)
    .leftJoin(
      keywordSearchVolume,
      and(
        eq(
          keywordSearchVolume.normalizedKeyword,
          serpKeywords.normalizedKeyword,
        ),
        eq(keywordSearchVolume.locationCode, serpKeywords.locationCode),
        eq(keywordSearchVolume.languageCode, serpKeywords.languageCode),
        freshnessCondition,
      ),
    )
    .where(
      and(
        eq(serpKeywords.active, true),
        activeTrackingExists(serpKeywords.id),
        isNull(keywordSearchVolume.normalizedKeyword),
        serpKeywordIds && serpKeywordIds.length > 0
          ? inArray(serpKeywords.id, serpKeywordIds)
          : undefined,
      ),
    )
    .groupBy(
      serpKeywords.normalizedKeyword,
      serpKeywords.locationCode,
      serpKeywords.languageCode,
    )
    .orderBy(
      asc(serpKeywords.locationCode),
      asc(serpKeywords.languageCode),
      asc(serpKeywords.normalizedKeyword),
    );
  return rows.map((row) => ({
    ...row,
    serpKeywordIds: row.serpKeywordIds.map(Number),
  }));
}

/**
 * All measurable technical units — the daily-cron branch of the enqueue sweep
 * (no explicit id set), filtered further in the service by cadence
 * (`isSerpKeywordDue`). Measurable means not admin-paused (`active`) AND
 * actively tracked by at least one project. Units whose trackings are all
 * paused, or that nobody tracks any more, are left out.
 */
export async function findAllMeasurable(): Promise<SerpKeywordRow[]> {
  return db
    .select()
    .from(serpKeywords)
    .where(
      and(eq(serpKeywords.active, true), activeTrackingExists(serpKeywords.id)),
    );
}

/**
 * The units among `ids` that some project actively tracks — the explicit-id
 * branch of the enqueue sweep (first measurement, retries). Deliberately
 * without the admin flag: a first measurement of an admin-paused unit still
 * goes out, as before. Returns `[]` without querying when `ids` is empty.
 */
export async function findMeasurableByIds(
  ids: number[],
): Promise<SerpKeywordRow[]> {
  if (ids.length === 0) return [];
  return db
    .select()
    .from(serpKeywords)
    .where(
      and(inArray(serpKeywords.id, ids), activeTrackingExists(serpKeywords.id)),
    );
}

/**
 * Stamps `last_enqueued_at` on a batch of units after a successful post —
 * unconditional on whether the post actually produced a logged task row
 * (see `serp-task-log.repo.ts`'s `insertLogRowsIgnoringDuplicates`; a null
 * `providerTaskId` still stamps this).
 */
export async function updateLastEnqueuedAtByIds(
  ids: number[],
  timestamp: Date,
): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(serpKeywords)
    .set({ lastEnqueuedAt: timestamp })
    .where(inArray(serpKeywords.id, ids));
}

/**
 * Clears the `last_enqueued_at` stamp of units whose post got no answer and
 * whose result never turned up, so the next scheduled run measures them again.
 *
 * A stamp is cleared only when it is older than `olderThan` and nothing came of
 * it: no result was imported since (`last_measured_at`), and no task log row
 * from that post exists (a unit with a log row is handled by the stale-row and
 * give-up sweeps, as before). A result that arrives late therefore wins, and
 * nothing is posted again for it.
 *
 * Returns the ids that were cleared.
 */
export async function clearUnansweredStamps(
  olderThan: Date,
): Promise<number[]> {
  const rows = await db
    .update(serpKeywords)
    .set({ lastEnqueuedAt: null })
    .where(
      and(
        lt(serpKeywords.lastEnqueuedAt, olderThan),
        sql`(${serpKeywords.lastMeasuredAt} is null or ${serpKeywords.lastMeasuredAt} < ${serpKeywords.lastEnqueuedAt})`,
        sql`not exists (
          select 1 from serp_task_log l
          where l.serp_keyword_id = ${serpKeywords.id}
            and l.enqueued_at >= ${serpKeywords.lastEnqueuedAt} - interval '1 hour'
        )`,
      ),
    )
    .returning({ id: serpKeywords.id });
  return rows.map((row) => row.id);
}

/**
 * Takes units for a scheduled post: stamps those not stamped since the start of
 * `at`'s UTC day and returns their ids. One statement, so two runs that overlap
 * cannot both take a unit.
 */
export async function claimForPost(ids: number[], at: Date): Promise<number[]> {
  if (ids.length === 0) return [];
  const startOfDay = new Date(
    Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()),
  );
  const rows = await db
    .update(serpKeywords)
    .set({ lastEnqueuedAt: at })
    .where(
      and(
        inArray(serpKeywords.id, ids),
        or(
          isNull(serpKeywords.lastEnqueuedAt),
          lt(serpKeywords.lastEnqueuedAt, startOfDay),
        ),
      ),
    )
    .returning({ id: serpKeywords.id });
  return rows.map((row) => row.id);
}

/**
 * Puts back the stamp a claim replaced, for a unit that was not posted after
 * all. A stamp written since the claim stays.
 */
export async function releaseClaim(
  id: number,
  previous: Date | null,
  claimedAt: Date,
): Promise<void> {
  await db
    .update(serpKeywords)
    .set({ lastEnqueuedAt: previous })
    .where(
      and(eq(serpKeywords.id, id), eq(serpKeywords.lastEnqueuedAt, claimedAt)),
    );
}

/** Stamps `last_measured_at` after a SERP result is imported for a unit. */
export async function updateLastMeasuredAt(
  id: number,
  timestamp: Date,
  executor: Omit<typeof db, "$client"> = db,
): Promise<void> {
  await executor
    .update(serpKeywords)
    .set({ lastMeasuredAt: timestamp })
    .where(eq(serpKeywords.id, id));
}

export type UpsertSearchVolumeInput = {
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
  searchVolume: number | null;
  cpc: number | null;
  competitionIndex: number | null;
  competition: string | null;
  lowTopOfPageBid: number | null;
  highTopOfPageBid: number | null;
  monthlySearches: unknown;
  fetchedAt: Date;
};

export const SEARCH_VOLUME_UPSERT_BATCH_SIZE = 500;

/**
 * Upsert a `keyword_search_volume` row, keyed on the
 * `(normalizedKeyword, locationCode, languageCode)` unique index. Kept for
 * single-row callers such as `recordEmptySearchVolumes`.
 */
export async function upsertSearchVolume(
  row: UpsertSearchVolumeInput,
): Promise<void> {
  await db
    .insert(keywordSearchVolume)
    .values(row)
    .onConflictDoUpdate({
      target: [
        keywordSearchVolume.normalizedKeyword,
        keywordSearchVolume.locationCode,
        keywordSearchVolume.languageCode,
      ],
      set: {
        searchVolume: row.searchVolume,
        cpc: row.cpc,
        competitionIndex: row.competitionIndex,
        competition: row.competition,
        lowTopOfPageBid: row.lowTopOfPageBid,
        highTopOfPageBid: row.highTopOfPageBid,
        monthlySearches: row.monthlySearches,
        fetchedAt: row.fetchedAt,
      },
    });
}

/**
 * Batch-upsert `keyword_search_volume` rows, deduplicated on
 * `(normalizedKeyword, locationCode, languageCode)` (last-write-wins) before
 * chunking into statements of `SEARCH_VOLUME_UPSERT_BATCH_SIZE` (500) rows.
 * Deduplicating up front prevents Postgres error `21000` ("ON CONFLICT DO
 * UPDATE command cannot affect row a second time") when a payload contains
 * multiple strings normalizing to the same unique key. No-ops with 0 queries
 * on empty input.
 */
export async function upsertSearchVolumes(
  rows: readonly UpsertSearchVolumeInput[],
): Promise<void> {
  if (rows.length === 0) return;

  const dedupedByKey = new Map<string, UpsertSearchVolumeInput>();
  for (const row of rows) {
    const key = `${row.normalizedKeyword}|${row.locationCode}|${row.languageCode}`;
    dedupedByKey.set(key, row);
  }
  const deduped = [...dedupedByKey.values()];

  for (let i = 0; i < deduped.length; i += SEARCH_VOLUME_UPSERT_BATCH_SIZE) {
    const batch = deduped.slice(i, i + SEARCH_VOLUME_UPSERT_BATCH_SIZE);
    await db
      .insert(keywordSearchVolume)
      .values(batch)
      .onConflictDoUpdate({
        target: [
          keywordSearchVolume.normalizedKeyword,
          keywordSearchVolume.locationCode,
          keywordSearchVolume.languageCode,
        ],
        set: {
          searchVolume: sql`excluded.search_volume`,
          cpc: sql`excluded.cpc`,
          competitionIndex: sql`excluded.competition_index`,
          competition: sql`excluded.competition`,
          lowTopOfPageBid: sql`excluded.low_top_of_page_bid`,
          highTopOfPageBid: sql`excluded.high_top_of_page_bid`,
          monthlySearches: sql`excluded.monthly_searches`,
          fetchedAt: sql`excluded.fetched_at`,
        },
      });
  }
}

/**
 * Every technical unit, newest-measured first. Split out of
 * server/utils/dataforseo-admin.ts (spec 5.1). Unbounded by design: this
 * backs the DataForSEO admin page, whose entire purpose is to show the full
 * inventory of units being paid for, and `serp_keywords` is a
 * one-row-per-unit table rather than a time series.
 */
export async function listAllOrderedByLastMeasured(): Promise<
  SerpKeywordRow[]
> {
  return db
    .select()
    .from(serpKeywords)
    .orderBy(desc(serpKeywords.lastMeasuredAt));
}

/**
 * Sets a technical unit's `active` (pause/resume) flag. Returns whether a row
 * matched — the caller turns that into a 404. Split out of
 * server/utils/dataforseo-admin.ts.
 */
export async function setActive(id: number, active: boolean): Promise<boolean> {
  const rows = await db
    .update(serpKeywords)
    .set({ active })
    .where(eq(serpKeywords.id, id))
    .returning({ id: serpKeywords.id });
  return rows.length > 0;
}
