import {
  createError,
  defineEventHandler,
  getRouterParams,
  setResponseHeader,
} from "h3";

import { verifyHosts } from "#server/services/indexnow/key";
import { requireProjectAccess } from "#server/services/projects/access";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { indexNowRetryAfterSeconds } from "#server/utils/indexnow-rate-limit";

/** Fetches the key file from the bare and the `www` host. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    // A project that is not the caller's is a 404 before anything is counted.
    await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.write",
    );

    const retryAfter = await indexNowRetryAfterSeconds(
      "verify",
      session.user.id,
      cuid as string,
    );
    if (retryAfter !== null) {
      setResponseHeader(event, "retry-after", retryAfter);
      throw createError({
        statusCode: 429,
        statusMessage: "Too many checks for this project, try again later",
        data: { retryAfterSeconds: retryAfter },
      });
    }

    return await verifyHosts(session.user.id, cuid as string);
  } catch (error) {
    handleServiceError(error);
  }
});
