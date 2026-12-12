import { createError } from "h3";

import { listAnalyticsProviders } from "#server/services/analytics/token-connections";
import { auth } from "#server/utils/auth";

/** The analytics sources a project can use, and what each one measures. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  return listAnalyticsProviders();
});
