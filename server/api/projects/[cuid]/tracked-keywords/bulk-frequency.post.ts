import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { requireOwnedProject } from "#server/services/projects/ownership";
import { bulkUpdateTrackedKeywordFetchFrequency } from "#server/services/serp/writes";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { isSerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    const project = await requireOwnedProject(session.user.id, cuid as string);

    const body = await readBody<{ ids?: string[]; fetchFrequency?: string }>(
      event,
    );
    const ids = Array.isArray(body?.ids)
      ? body.ids.filter((id): id is string => typeof id === "string")
      : [];
    if (ids.length === 0) {
      throw createError({ statusCode: 400, statusMessage: "No ids provided" });
    }
    if (!isSerpFetchFrequency(body?.fetchFrequency)) {
      throw createError({
        statusCode: 400,
        statusMessage: "Invalid fetchFrequency",
      });
    }

    const result = await bulkUpdateTrackedKeywordFetchFrequency(
      project.id,
      ids,
      body.fetchFrequency,
    );

    return { ok: true, updated: result.updated };
  } catch (error) {
    handleServiceError(error);
  }
});
