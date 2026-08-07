import { createError, defineEventHandler } from "h3";

import { listCountries } from "#server/services/dataforseo/reference-data";
import { auth } from "#server/utils/auth";
import type { DataForSeoLocationDto } from "~~/shared/types/dataforseo";

export default defineEventHandler(
  async (
    event,
  ): Promise<{
    countries: DataForSeoLocationDto[];
  }> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const countries = await listCountries();
    return { countries };
  },
);
