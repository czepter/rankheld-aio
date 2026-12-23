import { and, asc, gte, inArray, sql } from "drizzle-orm";

import { db } from "#server/db";
import { serpKeywordFrequencyChanges } from "#server/db/schema.postgres";
import type { SerpFrequencyChange } from "~~/shared/utils/serp-fetch-frequency";

/**
 * Stamped with the wall clock, not the transaction start: the caller holds the
 * unit's row lock, so the order of the stamps is the order of the switches.
 */
export async function insert(
  change: {
    serpKeywordId: number;
    previousFrequency: string;
    fetchFrequency: string;
  },
  executor: Omit<typeof db, "$client"> = db,
): Promise<void> {
  await executor
    .insert(serpKeywordFrequencyChanges)
    .values({ ...change, changedAt: sql`clock_timestamp()` });
}

/**
 * The switches of the units from the start of `from` (UTC) on, oldest first.
 * There is no upper bound: a day is judged by the first switch after it.
 */
export async function listSince(
  serpKeywordIds: readonly number[],
  from: string,
): Promise<SerpFrequencyChange[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select({
      serpKeywordId: serpKeywordFrequencyChanges.serpKeywordId,
      previousFrequency: serpKeywordFrequencyChanges.previousFrequency,
      changedAt: serpKeywordFrequencyChanges.changedAt,
    })
    .from(serpKeywordFrequencyChanges)
    .where(
      and(
        inArray(serpKeywordFrequencyChanges.serpKeywordId, [...serpKeywordIds]),
        gte(
          serpKeywordFrequencyChanges.changedAt,
          new Date(`${from}T00:00:00Z`),
        ),
      ),
    )
    .orderBy(
      asc(serpKeywordFrequencyChanges.changedAt),
      asc(serpKeywordFrequencyChanges.id),
    );
}
