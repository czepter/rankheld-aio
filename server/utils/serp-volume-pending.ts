import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import { db } from "#server/db";
import { keywordSearchVolume, serpKeywords } from "#server/db/schema.postgres";

export type VolumeUnit = {
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
};

/**
 * Distinct active keyword triples that have no keyword_search_volume row for the
 * current calendar month. Optionally restricted to a set of serp_keyword ids
 * (the on-add first-fetch path). Device-independent: rows differing only by
 * device collapse via selectDistinct on the triple.
 */
export async function selectPendingVolumeUnits(
  serpKeywordIds?: number[],
): Promise<VolumeUnit[]> {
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
        eq(
          keywordSearchVolume.normalizedKeyword,
          serpKeywords.normalizedKeyword,
        ),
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
