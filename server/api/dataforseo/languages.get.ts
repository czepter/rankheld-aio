import { asc } from "drizzle-orm";

import { db } from "~~/server/db";
import { dataforseoLanguages } from "~~/server/db/schema.postgres";
import { auth } from "~~/server/utils/auth";
import type { DataForSeoLanguageDto } from "~~/shared/types/dataforseo";

export default defineEventHandler(async (event): Promise<{
  languages: DataForSeoLanguageDto[];
}> => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const rows = await db
    .select({
      languageCode: dataforseoLanguages.languageCode,
      languageName: dataforseoLanguages.languageName,
    })
    .from(dataforseoLanguages)
    .orderBy(asc(dataforseoLanguages.languageName));

  return { languages: rows };
});
