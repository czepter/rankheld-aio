import {
  createError,
  defineEventHandler,
  getRouterParams,
  setResponseStatus,
} from "h3";

import { deleteAuditRun } from "#server/services/audit/runs";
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
    await deleteAuditRun(session.user.id, cuid, runCuid);
    setResponseStatus(event, 204);
    return null;
  } catch (error) {
    handleServiceError(error);
  }
});
