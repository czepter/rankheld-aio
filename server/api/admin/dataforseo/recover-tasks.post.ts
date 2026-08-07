import { requireAdmin } from "~~/server/utils/require-admin";
import { recoverSerpTasksByProviderId } from "~~/server/services/serp/import";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const body = await readBody<{ taskIds?: unknown }>(event);
  const taskIds = Array.isArray(body?.taskIds)
    ? body.taskIds
        .filter((id): id is string => typeof id === "string")
        .map((id) => id.trim())
        .filter((id) => id.length > 0)
    : [];
  if (taskIds.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: "No task ids provided",
    });
  }

  const results = await recoverSerpTasksByProviderId(taskIds);
  return { results };
});
