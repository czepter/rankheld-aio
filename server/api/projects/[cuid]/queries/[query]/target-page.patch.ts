import { z } from "zod";

import { setKeywordQueryTargetPageForUser } from "#server/services/performance/target-pages";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

const bodySchema = z.object({
  targetPageCuid: z.string().min(1),
});

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, query } = getRouterParams(event);
  if (typeof cuid !== "string" || typeof query !== "string") {
    throw createError({ statusCode: 404 });
  }

  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  const filters = getProjectPerformanceRequestFilters(event);

  try {
    const result = await setKeywordQueryTargetPageForUser(
      session.user.id,
      cuid,
      query,
      body.data.targetPageCuid,
      { filters },
    );

    return {
      ...result,
      filters: {
        startDate: filters.startDate,
        endDate: filters.endDate,
        country: filters.country,
      },
    };
  } catch (error) {
    handleServiceError(error);
  }
});
