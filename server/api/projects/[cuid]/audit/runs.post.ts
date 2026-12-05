import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
  setResponseStatus,
} from "h3";

import { startAuditRun } from "#server/services/audit/runs";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { isBrowserlessConfigured } from "#server/workers/lib/browserless";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event) as { cuid: string };
  const body = await readBody(event);

  try {
    const run = await startAuditRun(session.user.id, cuid, body ?? {}, {
      renderAvailable: isBrowserlessConfigured(),
    });
    setResponseStatus(event, 201);
    return run;
  } catch (error) {
    handleServiceError(error);
  }
});
