import {
  createError,
  defineEventHandler,
  getQuery,
  getRouterParams,
} from "h3";

import { listSavedKeywords } from "#server/services/research/saved-keywords";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { parseSavedKeywordListQuery } from "~~/shared/utils/saved-keywords";

/** The saved keywords, filtered, sorted and paged on the server. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const parsed = parseSavedKeywordListQuery(getQuery(event));
  if (!parsed.ok) {
    throw createError({ statusCode: 400, statusMessage: parsed.message });
  }
  try {
    return await listSavedKeywords(session.user.id, cuid as string, parsed.query);
  } catch (error) {
    handleServiceError(error);
  }
});
