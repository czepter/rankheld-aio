import { createError, defineEventHandler, getRouterParams } from "h3";

import { getCwvReport } from "#server/services/cwv/report";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event);

  try {
    return await getCwvReport(session.user.id, cuid as string);
  } catch (error) {
    handleServiceError(error);
  }
});
