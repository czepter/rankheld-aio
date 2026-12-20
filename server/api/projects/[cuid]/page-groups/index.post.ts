import { createPageGroup } from "#server/services/groups/page-group-writes";
import { requireProjectAccess } from "#server/services/projects/access";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { pageGroupBodySchema } from "#server/utils/page-group-rule-input";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { PageGroupMutationResponse } from "~~/shared/types/page-groups";

export default defineEventHandler(
  async (event): Promise<PageGroupMutationResponse> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const projectCuid = getRouterParam(event, "cuid");
    if (!projectCuid) throw createError({ statusCode: 404 });

    const filters = getProjectPerformanceRequestFilters(event);

    // Resolve/authorize the project BEFORE validating the body: a request
    // with both an invalid body and a nonexistent/foreign project cuid must
    // still 404, matching the pre-service-extraction ordering.
    try {
      await requireProjectAccess(session.user.id, projectCuid, "project.write");
    } catch (error) {
      handleServiceError(error);
    }

    const body = await readValidatedBody(event, pageGroupBodySchema.safeParse);
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    try {
      const group = await createPageGroup(
        session.user.id,
        projectCuid,
        { name: body.data.name, rules: body.data.rules },
        filters,
      );

      return { group };
    } catch (error) {
      handleServiceError(error);
    }
  },
);
