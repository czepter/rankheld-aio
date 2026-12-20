import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { requireProjectAccess } from "#server/services/projects/access";
import {
  bulkUpdateTrackedKeywords,
  MAX_BULK_TRACKED_KEYWORD_IDS,
} from "#server/services/serp/writes";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    const project = await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.write",
    );

    const body = await readBody<{
      ids?: string[];
      targetPageId?: string | null;
    }>(event);
    const ids = Array.isArray(body?.ids)
      ? body.ids.filter((id): id is string => typeof id === "string")
      : [];
    if (ids.length === 0) {
      throw createError({ statusCode: 400, statusMessage: "No ids provided" });
    }
    if (ids.length > MAX_BULK_TRACKED_KEYWORD_IDS) {
      throw createError({ statusCode: 400, statusMessage: "Too many ids" });
    }
    const targetPageId =
      typeof body?.targetPageId === "string" ? body.targetPageId : null;

    const result = await bulkUpdateTrackedKeywords(project.id, ids, {
      targetPageId,
    });

    return { ok: true, updated: result.updated };
  } catch (error) {
    handleServiceError(error);
  }
});
