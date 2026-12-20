import { createKeywordGroup } from "#server/services/groups/keyword-group-writes";
import { requireProjectAccess } from "#server/services/projects/access";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { keywordGroupBodySchema } from "#server/utils/keyword-group-rule-input";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { KeywordGroupMutationResponse } from "~~/shared/types/keyword-groups";

export default defineEventHandler(
  async (event): Promise<KeywordGroupMutationResponse> => {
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

    const body = await readValidatedBody(
      event,
      keywordGroupBodySchema.safeParse,
    );
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    try {
      const group = await createKeywordGroup(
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
