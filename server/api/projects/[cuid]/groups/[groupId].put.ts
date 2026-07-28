import { resolveKeywordGroup, updateKeywordGroup } from "#server/services/groups/keyword-group-writes";
import { ServiceError } from "#server/services/errors";
import { auth } from "#server/utils/auth";
import { keywordGroupBodySchema } from "#server/utils/keyword-group-rule-input";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { KeywordGroupMutationResponse } from "~~/shared/types/keyword-groups";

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
  async (event): Promise<KeywordGroupMutationResponse> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const projectCuid = getRouterParam(event, "cuid");
    if (!projectCuid) throw createError({ statusCode: 404 });

    const groupId = getRouterParam(event, "groupId") as string;
    const filters = getProjectPerformanceRequestFilters(event);

    // Resolve/authorize the group BEFORE validating the body: a request with
    // both an invalid body and a nonexistent/foreign groupId must still 404,
    // not 400 — see server/services/groups/keyword-group-writes.ts#resolveKeywordGroup.
    try {
      await resolveKeywordGroup(session.user.id, projectCuid, groupId);
    } catch (error) {
      throwAsHttpError(error);
    }

    const body = await readValidatedBody(event, keywordGroupBodySchema.safeParse);
    if (!body.success) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid body",
        data: body.error.flatten(),
      });
    }

    try {
      const group = await updateKeywordGroup(
        session.user.id,
        projectCuid,
        groupId,
        { name: body.data.name, rules: body.data.rules },
        filters,
      );

      return { group };
    } catch (error) {
      throwAsHttpError(error);
    }
  },
);
