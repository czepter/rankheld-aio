import { and, eq, inArray } from "drizzle-orm";

import { db } from "#server/db";
import { trackedKeywords } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { recomputeSerpKeywordFrequency } from "#server/utils/serp-keywords";
import { isSerpFetchFrequency } from "~~/shared/utils/serp-fetch-frequency";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);

  const body = await readBody<{ ids?: string[]; fetchFrequency?: string }>(event);
  const ids = Array.isArray(body?.ids)
    ? body.ids.filter((id): id is string => typeof id === "string")
    : [];
  if (ids.length === 0) {
    throw createError({ statusCode: 400, statusMessage: "No ids provided" });
  }
  if (!isSerpFetchFrequency(body?.fetchFrequency)) {
    throw createError({ statusCode: 400, statusMessage: "Invalid fetchFrequency" });
  }

  const updated = await db
    .update(trackedKeywords)
    .set({ fetchFrequency: body.fetchFrequency })
    .where(
      and(
        eq(trackedKeywords.projectId, project.id),
        inArray(trackedKeywords.cuid, ids),
      ),
    )
    .returning({ serpKeywordId: trackedKeywords.serpKeywordId });

  const distinctUnits = [...new Set(updated.map((r) => r.serpKeywordId))];
  for (const serpKeywordId of distinctUnits) {
    await recomputeSerpKeywordFrequency(serpKeywordId);
  }

  return { ok: true, updated: updated.length };
});
