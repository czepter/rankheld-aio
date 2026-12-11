import { createError, defineEventHandler, getRouterParams } from "h3";

import { getUrlInspectionQuota } from "#server/services/gsc/url-inspection";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

/**
 * What is left of the property's URL inspections today. Rankheld's own count,
 * not Google's: the UI says "ungefähr".
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    return await getUrlInspectionQuota(session.user.id, cuid as string);
  } catch (error) {
    handleServiceError(error);
  }
});
