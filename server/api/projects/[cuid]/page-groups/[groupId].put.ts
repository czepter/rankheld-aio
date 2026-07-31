import {
  resolvePageGroup,
  updatePageGroup,
} from "#server/services/groups/page-group-writes";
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

    const groupId = getRouterParam(event, "groupId") as string;
    const filters = getProjectPerformanceRequestFilters(event);

    // Resolve/authorize the group BEFORE validating the body: a request with
    // both an invalid body and a nonexistent/foreign groupId must still 404,
    // not 400 — see server/services/groups/page-group-writes.ts#resolvePageGroup.
    try {
      await resolvePageGroup(session.user.id, projectCuid, groupId);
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
      const group = await updatePageGroup(
        session.user.id,
        projectCuid,
        groupId,
        { name: body.data.name, rules: body.data.rules },
        filters,
      );

      return { group };
    } catch (error) {
      handleServiceError(error);
    }
  },
);
