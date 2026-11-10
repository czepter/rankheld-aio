import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { requireOwnedProject } from "#server/services/projects/ownership";
import { bulkUpdateTrackedKeywordMeasureMode } from "#server/services/serp/writes";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { isSerpMeasureMode } from "~~/shared/utils/serp-measure-mode";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    const project = await requireOwnedProject(session.user.id, cuid as string);

    const body = await readBody<{ ids?: string[]; measureMode?: string }>(
      event,
    );
    const ids = Array.isArray(body?.ids)
      ? body.ids.filter((id): id is string => typeof id === "string")
      : [];
    if (ids.length === 0) {
      throw createError({ statusCode: 400, statusMessage: "No ids provided" });
    }
    if (!isSerpMeasureMode(body?.measureMode)) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid measureMode",
      });
    }

    const result = await bulkUpdateTrackedKeywordMeasureMode(
      project.id,
      ids,
      body.measureMode,
    );

    return { ok: true, updated: result.updated };
  } catch (error) {
    handleServiceError(error);
  }
});
