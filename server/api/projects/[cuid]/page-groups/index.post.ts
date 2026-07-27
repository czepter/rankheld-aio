import { createPageGroup } from "#server/services/groups/page-group-writes";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { auth } from "#server/utils/auth";
import { pageGroupBodySchema } from "#server/utils/page-group-rule-input";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { PageGroupMutationResponse } from "~~/shared/types/page-groups";

function throwAsHttpError(error: unknown): never {
  if (error instanceof ServiceError) {
    throw createError(
      error.statusCode < 500
        ? { statusCode: error.statusCode, statusMessage: error.message }
        : { statusCode: error.statusCode },
    );
  }
  throw error;
}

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
      await requireOwnedProject(session.user.id, projectCuid);
    } catch (error) {
      throwAsHttpError(error);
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
      throwAsHttpError(error);
    }
  },
);
