import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";

import { listPageComparisons } from "#server/services/page-comparison/list";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import type { PageComparisonListItemDto } from "~~/shared/types/page-comparison";
import { pageComparisonListQuerySchema } from "~~/shared/utils/page-comparison-input";

export default defineEventHandler(
  async (
    event,
  ): Promise<{
    items: PageComparisonListItemDto[];
    nextBefore: string | null;
  }> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });
    const { cuid, id } = getRouterParams(event);

    const query = pageComparisonListQuerySchema.safeParse(getQuery(event));
    if (!query.success) {
      throw createError({ statusCode: 400, statusMessage: "Invalid query" });
    }

    try {
      return await listPageComparisons(
        session.user.id,
        cuid as string,
        id as string,
        query.data,
      );
    } catch (error) {
      handleServiceError(error);
    }
  },
);
