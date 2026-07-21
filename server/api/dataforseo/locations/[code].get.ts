import { eq } from "drizzle-orm";

import { db } from "~~/server/db";
import { dataforseoLocations } from "~~/server/db/schema.postgres";
import { auth } from "~~/server/utils/auth";
import type { DataForSeoLocationDto } from "~~/shared/types/dataforseo";

export default defineEventHandler(async (event): Promise<{
  location: DataForSeoLocationDto | null;
}> => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { code } = getRouterParams(event);
  const locationCode = Number(code);
  if (!Number.isInteger(locationCode)) {
    throw createError({ statusCode: 400, statusMessage: "Invalid location code" });
  }

  const [row] = await db
    .select({
      locationCode: dataforseoLocations.locationCode,
      locationName: dataforseoLocations.locationName,
      countryIsoCode: dataforseoLocations.countryIsoCode,
      locationType: dataforseoLocations.locationType,
      defaultLanguageCode: dataforseoLocations.defaultLanguageCode,
    })
    .from(dataforseoLocations)
    .where(eq(dataforseoLocations.locationCode, locationCode))
    .limit(1);

  return { location: row ?? null };
});
