import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { projectDomain } from "#server/services/serp/constants";
import { getTrackedKeywordDetail } from "#server/services/serp/detail";
import { updateTrackedKeyword } from "#server/services/serp/writes";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, id } = getRouterParams(event);

  try {
    const project = await requireOwnedProject(session.user.id, cuid as string);

    const body = await readBody<{
      active?: boolean;
      targetPageId?: string | null;
      groupId?: string | null;
      fetchFrequency?: string;
    }>(event);

    const result = await updateTrackedKeyword(project.id, id as string, {
      active: body?.active,
      targetPageId: body?.targetPageId,
      groupId: body?.groupId,
      fetchFrequency: body?.fetchFrequency,
    });

    if (!result.ok) {
      throw createError({ statusCode: 404, statusMessage: result.reason });
    }

    const detail = await getTrackedKeywordDetail(
      project.id,
      projectDomain(project.rootUrl),
      id as string,
    );
    if (!detail) throw createError({ statusCode: 404, statusMessage: "not_found" });

    return detail;
  } catch (error) {
    if (error instanceof ServiceError) {
      throw createError(
        error.statusCode < 500
          ? { statusCode: error.statusCode, statusMessage: error.message }
          : { statusCode: error.statusCode },
      );
    }
    throw error;
  }
});
