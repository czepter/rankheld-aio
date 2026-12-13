import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";

import {
  getOnpageEvents,
  parsePeriodDays,
} from "#server/services/onpage-events/report";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const firstValue = (value: unknown) =>
  Array.isArray(value) ? value[0] : value;

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event);
  const query = getQuery(event);

  const rawDays = firstValue(query.days);
  if (rawDays !== undefined && parsePeriodDays(rawDays) !== Number(rawDays)) {
    throw createError({ statusCode: 400, statusMessage: "Invalid days" });
  }

  const rawGroup = firstValue(query.group);
  const groupCuid =
    typeof rawGroup === "string" && /^[\w-]{1,64}$/.test(rawGroup)
      ? rawGroup
      : null;
  if (rawGroup !== undefined && rawGroup !== "" && groupCuid === null) {
    throw createError({ statusCode: 400, statusMessage: "Invalid group" });
  }

  const rawPage = firstValue(query.page);
  const pageCuid =
    typeof rawPage === "string" && /^[\w-]{1,64}$/.test(rawPage)
      ? rawPage
      : null;
  if (rawPage !== undefined && rawPage !== "" && pageCuid === null) {
    throw createError({ statusCode: 400, statusMessage: "Invalid page" });
  }

  /* `limit=0` asks for the counts only, as the sidebar badge does. */
  const rawLimit = firstValue(query.limit);
  const limit = rawLimit === undefined ? undefined : Number(rawLimit);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
    throw createError({ statusCode: 400, statusMessage: "Invalid limit" });
  }

  try {
    return await getOnpageEvents(session.user.id, cuid as string, {
      days: parsePeriodDays(rawDays),
      groupCuid,
      pageCuid,
      limit,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
