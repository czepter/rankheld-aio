import { createError, defineEventHandler, getRouterParams } from "h3";

import { cancelAuditRun } from "#server/services/audit/runs";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, runCuid } = getRouterParams(event) as {
    cuid: string;
    runCuid: string;
  };

  try {
    return await cancelAuditRun(session.user.id, cuid, runCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
