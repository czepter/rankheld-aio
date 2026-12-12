import {
  createError,
  defineEventHandler,
  getRouterParams,
} from "h3";

import { listTags } from "#server/services/research/keyword-tags";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** The project's tags with how many saved and tracked keywords carry each. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  try {
    return await listTags(session.user.id, cuid as string);
  } catch (error) {
    handleServiceError(error);
  }
});
