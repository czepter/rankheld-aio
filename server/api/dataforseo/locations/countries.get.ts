import { asc, eq } from "drizzle-orm";

import { db } from "~~/server/db";
import { dataforseoLocations } from "~~/server/db/schema.postgres";
import { auth } from "~~/server/utils/auth";
import type { DataForSeoLocationDto } from "~~/shared/types/dataforseo";

export default defineEventHandler(async (event): Promise<{
  countries: DataForSeoLocationDto[];
}> => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const rows = await db
    .select({
      locationCode: dataforseoLocations.locationCode,
      locationName: dataforseoLocations.locationName,
      countryIsoCode: dataforseoLocations.countryIsoCode,
      locationType: dataforseoLocations.locationType,
      defaultLanguageCode: dataforseoLocations.defaultLanguageCode,
    })
    .from(dataforseoLocations)
    .where(eq(dataforseoLocations.locationType, "Country"))
    .orderBy(asc(dataforseoLocations.locationName));

  return { countries: rows };
});
