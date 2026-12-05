import { createError, defineEventHandler, getRouterParams } from "h3";

import { getAuditSchedule } from "#server/services/audit/schedule";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event) as { cuid: string };

  try {
    return await getAuditSchedule(session.user.id, cuid);
  } catch (error) {
    handleServiceError(error);
  }
});
