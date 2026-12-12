import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
} from "h3";

import { bulkDelete } from "#server/services/research/saved-keywords";
import { auth } from "#server/utils/auth";
import { bulkDeleteBodySchema } from "#server/utils/saved-keywords-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** Deletes up to 2,000 saved keywords and the metrics only they kept. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = bulkDeleteBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await bulkDelete(session.user.id, cuid as string, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
