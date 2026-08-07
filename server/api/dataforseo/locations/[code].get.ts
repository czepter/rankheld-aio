import { createError, defineEventHandler, getRouterParams } from "h3";

import { getLocationByCode } from "#server/services/dataforseo/reference-data";
import { auth } from "#server/utils/auth";
import type { DataForSeoLocationDto } from "~~/shared/types/dataforseo";

export default defineEventHandler(
  async (
    event,
  ): Promise<{
    location: DataForSeoLocationDto | null;
  }> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { code } = getRouterParams(event);
    const locationCode = Number(code);
    if (!Number.isInteger(locationCode)) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid location code",
      });
    }

    const location = await getLocationByCode(locationCode);
    return { location };
  },
);
