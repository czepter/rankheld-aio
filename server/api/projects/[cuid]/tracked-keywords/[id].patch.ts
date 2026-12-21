import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/serp/constants";
import { getTrackedKeywordDetail } from "#server/services/serp/detail";
import { updateTrackedKeyword } from "#server/services/serp/writes";
import { hidingAmounts } from "#server/services/spend/owner-amounts";
import { getProjectPerformanceDefaultDateRange } from "#server/utils/project-performance-filters";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, id } = getRouterParams(event);

  try {
    const project = await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.write",
    );

    const body = await readBody<{
      active?: boolean;
      targetPageId?: string | null;
      groupId?: string | null;
      fetchFrequency?: string;
    }>(event);

    const result = await hidingAmounts(session.user.id, () =>
      updateTrackedKeyword(project.id, id as string, {
        active: body?.active,
        targetPageId: body?.targetPageId,
        groupId: body?.groupId,
        fetchFrequency: body?.fetchFrequency,
      }),
    );

    if (!result.ok) {
      throw createError({ statusCode: 404, statusMessage: result.reason });
    }

    // A PATCH request carries no date-range query — the refreshed detail it
    // returns uses the same default window a GET with no filters would (see
    // server/utils/project-performance-filters.ts's default: last 3 months,
    // compare to the previous period).
    const detail = await getTrackedKeywordDetail(
      project.id,
      projectDomain(project.rootUrl),
      id as string,
      { ...getProjectPerformanceDefaultDateRange(), compare: "previous" },
    );
    if (!detail)
      throw createError({ statusCode: 404, statusMessage: "not_found" });

    return detail;
  } catch (error) {
    handleServiceError(error);
  }
});
