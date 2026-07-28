import { asc } from "drizzle-orm";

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
