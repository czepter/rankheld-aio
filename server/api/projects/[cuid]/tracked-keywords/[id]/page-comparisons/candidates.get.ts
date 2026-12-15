import { createError, defineEventHandler, getRouterParams } from "h3";

import { getComparisonCandidates } from "#server/services/page-comparison/candidates";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import type { ComparisonCandidatesDto } from "~~/shared/types/page-comparison";

export default defineEventHandler(
  async (event): Promise<ComparisonCandidatesDto> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });
    const { cuid, id } = getRouterParams(event);

    try {
      return await getComparisonCandidates(
        session.user.id,
        cuid as string,
        id as string,
      );
    } catch (error) {
      handleServiceError(error);
    }
  },
);
