import { createError, defineEventHandler, getRouterParams } from "h3";

import { requireOwnedProject } from "#server/services/projects/ownership";
import {
  getProjectMonthlyForecast,
  withShownEstimate,
} from "#server/services/serp/cost-estimate";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import type { ShownProjectCostForecast } from "~~/shared/utils/serp-cost-estimate";

export default defineEventHandler(
  async (event): Promise<ShownProjectCostForecast> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid } = getRouterParams(event);

    try {
      const project = await requireOwnedProject(
        session.user.id,
        cuid as string,
      );
      return await withShownEstimate(
        session.user.id,
        getProjectMonthlyForecast(project.id),
      );
    } catch (error) {
      handleServiceError(error);
    }
  },
);
