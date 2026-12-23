import { updateTrackedKeywordActive } from "~~/server/services/serp/keyword-units";
import { handleServiceError } from "~~/server/utils/service-error-http";
import { requireAdmin } from "~~/server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const id = Number(getRouterParam(event, "id"));
  if (!Number.isFinite(id)) throw createError({ statusCode: 400 });

  const body = await readBody<{ active: boolean }>(event);
  if (typeof body?.active !== "boolean") {
    throw createError({ statusCode: 400, message: "active must be boolean" });
  }

  try {
    const result = await updateTrackedKeywordActive(id, body.active);
    if (!result) throw createError({ statusCode: 404 });

    return { ok: true };
  } catch (error) {
    handleServiceError(error);
  }
});
