import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";

import { getPageComparison } from "#server/services/page-comparison/get";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import type { PageComparisonDto } from "~~/shared/types/page-comparison";
import { pageComparisonGetQuerySchema } from "~~/shared/utils/page-comparison-input";

export default defineEventHandler(async (event): Promise<PageComparisonDto> => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, comparisonId } = getRouterParams(event);

  const query = pageComparisonGetQuerySchema.safeParse(getQuery(event));
  if (!query.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid query" });
  }

  try {
    return await getPageComparison(
      session.user.id,
      cuid as string,
      comparisonId as string,
      { allTerms: query.data.terms === "all" },
    );
  } catch (error) {
    handleServiceError(error);
  }
});
