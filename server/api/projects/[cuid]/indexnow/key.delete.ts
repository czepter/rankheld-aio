import {
  createError,
  defineEventHandler,
  getRouterParams,
  setResponseStatus,
} from "h3";

import { deleteKey } from "#server/services/indexnow/key";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

/** Removes the key and what is known about each URL. The log stays. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    await deleteKey(session.user.id, cuid as string);
    setResponseStatus(event, 204);
    return null;
  } catch (error) {
    handleServiceError(error);
  }
});
