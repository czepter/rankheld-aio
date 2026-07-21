import { eq } from "drizzle-orm";

import { db } from "~~/server/db";
import { trackedKeywords } from "~~/server/db/schema.postgres";
import { requireAdmin } from "~~/server/utils/require-admin";
import { recomputeSerpKeywordFrequency } from "~~/server/utils/serp-keywords";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const id = Number(getRouterParam(event, "id"));
  if (!Number.isFinite(id)) throw createError({ statusCode: 400 });

  const body = await readBody<{ active: boolean }>(event);
  if (typeof body?.active !== "boolean") {
    throw createError({ statusCode: 400, message: "active must be boolean" });
  }

  const rows = await db
    .update(trackedKeywords)
    .set({ active: body.active })
    .where(eq(trackedKeywords.id, id))
    .returning({ id: trackedKeywords.id, serpKeywordId: trackedKeywords.serpKeywordId });
  if (rows.length === 0) throw createError({ statusCode: 404 });

  await recomputeSerpKeywordFrequency(rows[0]!.serpKeywordId);

  return { ok: true };
});
