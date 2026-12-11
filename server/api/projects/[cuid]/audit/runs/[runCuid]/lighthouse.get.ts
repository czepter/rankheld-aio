import { createError, defineEventHandler, getRouterParams } from "h3";

import { getAuditLighthouse } from "#server/services/audit/lighthouse";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** The pages an audit run measured, per device, and the measurements that failed. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, runCuid } = getRouterParams(event) as {
    cuid: string;
    runCuid: string;
  };

  try {
    return await getAuditLighthouse(session.user.id, cuid, runCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
