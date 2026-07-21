import { and, asc, eq, ilike, ne } from "drizzle-orm";

import { db } from "~~/server/db";
import { dataforseoLocations } from "~~/server/db/schema.postgres";
import { auth } from "~~/server/utils/auth";
import type { DataForSeoLocationDto } from "~~/shared/types/dataforseo";

const RESULT_LIMIT = 25;

export default defineEventHandler(async (event): Promise<{
  locations: DataForSeoLocationDto[];
}> => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const query = getQuery(event);
  const countryIsoCode =
    typeof query.countryCode === "string" ? query.countryCode.toUpperCase() : "";
  const search = typeof query.q === "string" ? query.q.trim() : "";
  if (!countryIsoCode || search.length < 2) {
    return { locations: [] };
  }

  const rows = await db
    .select({
      locationCode: dataforseoLocations.locationCode,
      locationName: dataforseoLocations.locationName,
      countryIsoCode: dataforseoLocations.countryIsoCode,
      locationType: dataforseoLocations.locationType,
      defaultLanguageCode: dataforseoLocations.defaultLanguageCode,
    })
    .from(dataforseoLocations)
    .where(
      and(
        eq(dataforseoLocations.countryIsoCode, countryIsoCode),
        ne(dataforseoLocations.locationType, "Country"),
        ilike(dataforseoLocations.locationName, `%${search}%`),
      ),
    )
    .orderBy(asc(dataforseoLocations.locationName))
    .limit(RESULT_LIMIT);

  return { locations: rows };
});
