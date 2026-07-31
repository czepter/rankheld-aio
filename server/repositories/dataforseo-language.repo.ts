import { asc, sql } from "drizzle-orm";

import { db } from "#server/db";
import { dataforseoLanguages } from "#server/db/schema.postgres";

export type DataForSeoLanguageRow = {
  languageCode: string;
  languageName: string;
};

const SELECTION = {
  languageCode: dataforseoLanguages.languageCode,
  languageName: dataforseoLanguages.languageName,
};

/** Every cached DataForSEO language, alphabetical by display name. */
export async function listAllOrderedByName(): Promise<DataForSeoLanguageRow[]> {
  return db
    .select(SELECTION)
    .from(dataforseoLanguages)
    .orderBy(asc(dataforseoLanguages.languageName));
}

export type DataForSeoLanguageUpsert = {
  languageCode: string;
  languageName: string;
};

/**
 * Insert-or-replace a batch of reference languages, keyed on `language_code`.
 * Split out of server/utils/dataforseo-locations-sync.ts (spec 5.1).
 */
export async function upsertMany(
  rows: DataForSeoLanguageUpsert[],
): Promise<void> {
  if (rows.length === 0) return;

  await db
    .insert(dataforseoLanguages)
    .values(rows)
    .onConflictDoUpdate({
      target: dataforseoLanguages.languageCode,
      set: {
        languageName: sql`excluded.language_name`,
        updatedAt: sql`now()`,
      },
    });
}
