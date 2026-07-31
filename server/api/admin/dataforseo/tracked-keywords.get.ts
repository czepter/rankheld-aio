import { listTrackedKeywordsBySerpKeywordId } from "~~/server/services/admin/tracked-keywords";
import { requireAdmin } from "~~/server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const query = getQuery(event);
  const serpKeywordId = Number(query.serpKeywordId);
  if (!Number.isFinite(serpKeywordId)) {
    throw createError({ statusCode: 400, message: "serpKeywordId required" });
  }

  const rows = await listTrackedKeywordsBySerpKeywordId(serpKeywordId);

  return { trackedKeywords: rows };
});
