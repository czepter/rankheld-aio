import { createError, defineEventHandler, getRouterParams } from "h3";

import { getComparisonPositionHistory } from "#server/services/page-comparison/positions";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import type { ComparisonPositionHistoryDto } from "~~/shared/types/page-comparison";

export default defineEventHandler(
  async (event): Promise<ComparisonPositionHistoryDto> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });
    const { cuid, comparisonId } = getRouterParams(event);

    try {
      return await getComparisonPositionHistory(
        session.user.id,
        cuid as string,
        comparisonId as string,
      );
    } catch (error) {
      handleServiceError(error);
    }
  },
);
