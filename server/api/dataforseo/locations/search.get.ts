import { createError, defineEventHandler, getQuery } from "h3";

import { searchLocations } from "#server/services/dataforseo/reference-data";
import { auth } from "#server/utils/auth";
import type { DataForSeoLocationDto } from "~~/shared/types/dataforseo";

export default defineEventHandler(
  async (
    event,
  ): Promise<{
    locations: DataForSeoLocationDto[];
  }> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const query = getQuery(event);
    const countryIsoCode =
      typeof query.countryCode === "string"
        ? query.countryCode.toUpperCase()
        : "";
    const search = typeof query.q === "string" ? query.q.trim() : "";

    const locations = await searchLocations(countryIsoCode, search);
    return { locations };
  },
);
