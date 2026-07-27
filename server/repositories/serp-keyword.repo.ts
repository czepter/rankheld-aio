import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import { db } from "#server/db";
import { keywordSearchVolume, serpKeywords } from "#server/db/schema.postgres";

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

/** A single technical unit by id. Consumed by `getTrackedKeywordDetail`/`getTrackedKeywordHistory`. */
export async function findById(id: number): Promise<SerpKeywordRow | undefined> {
  const rows = await db.select().from(serpKeywords).where(eq(serpKeywords.id, id)).limit(1);
  return rows[0];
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
 */
export async function updateFetchFrequency(
  id: number,
  fetchFrequency: string,
): Promise<void> {
  await db.update(serpKeywords).set({ fetchFrequency }).where(eq(serpKeywords.id, id));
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
};

/**
 * Distinct active technical units with no `keyword_search_volume` row for the
 * current calendar month, optionally restricted to a set of serp_keyword ids
 * (the on-add first-fetch path). Moved as-is from
 * server/utils/serp-volume-pending.ts's `selectPendingVolumeUnits` — consumed
 * by the volume-refresh worker (sub-project 5's scope), which this task does
 * not touch.
 */
export async function selectPendingVolumeUnits(
  serpKeywordIds?: number[],
): Promise<PendingVolumeUnitRow[]> {
  const monthStart = sql`date_trunc('month', now())`;

  return db
    .selectDistinct({
      normalizedKeyword: serpKeywords.normalizedKeyword,
      locationCode: serpKeywords.locationCode,
      languageCode: serpKeywords.languageCode,
    })
    .from(serpKeywords)
    .leftJoin(
      keywordSearchVolume,
      and(
        eq(keywordSearchVolume.normalizedKeyword, serpKeywords.normalizedKeyword),
        eq(keywordSearchVolume.locationCode, serpKeywords.locationCode),
        eq(keywordSearchVolume.languageCode, serpKeywords.languageCode),
        sql`${keywordSearchVolume.fetchedAt} >= ${monthStart}`,
      ),
    )
    .where(
      and(
        eq(serpKeywords.active, true),
        isNull(keywordSearchVolume.normalizedKeyword),
        serpKeywordIds && serpKeywordIds.length > 0
          ? inArray(serpKeywords.id, serpKeywordIds)
          : undefined,
      ),
    );
}
