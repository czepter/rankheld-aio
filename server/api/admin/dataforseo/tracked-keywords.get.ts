import { eq } from "drizzle-orm";

import { db } from "~~/server/db";
import { projects, trackedKeywords } from "~~/server/db/schema.postgres";
import { requireAdmin } from "~~/server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const query = getQuery(event);
  const serpKeywordId = Number(query.serpKeywordId);
  if (!Number.isFinite(serpKeywordId)) {
    throw createError({ statusCode: 400, message: "serpKeywordId required" });
  }

  const rows = await db
    .select({
      id: trackedKeywords.id,
      cuid: trackedKeywords.cuid,
      projectId: trackedKeywords.projectId,
      projectName: projects.rootUrl,
      keyword: trackedKeywords.keyword,
      active: trackedKeywords.active,
    })
    .from(trackedKeywords)
    .innerJoin(projects, eq(trackedKeywords.projectId, projects.id))
    .where(eq(trackedKeywords.serpKeywordId, serpKeywordId));

  return { trackedKeywords: rows };
});
