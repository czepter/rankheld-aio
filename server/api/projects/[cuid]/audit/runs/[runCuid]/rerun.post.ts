import {
  createError,
  defineEventHandler,
  getRouterParams,
  setResponseStatus,
} from "h3";

import { rerunAuditRun } from "#server/services/audit/runs";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { isBrowserlessConfigured } from "#server/workers/lib/browserless";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, runCuid } = getRouterParams(event) as {
    cuid: string;
    runCuid: string;
  };

  try {
    const run = await rerunAuditRun(session.user.id, cuid, runCuid, {
      renderAvailable: isBrowserlessConfigured(),
    });
    setResponseStatus(event, 201);
    return run;
  } catch (error) {
    handleServiceError(error);
  }
});
