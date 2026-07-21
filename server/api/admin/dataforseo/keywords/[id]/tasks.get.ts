import { desc, eq, sql } from "drizzle-orm";

import { db, schema } from "~~/server/db";
import { requireAdmin } from "~~/server/utils/require-admin";

function normalizeDate(value: Date | number | string | null) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "number") return new Date(value).toISOString();
  if (typeof value === "string") return new Date(value).toISOString();
  return null;
}

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const id = Number(getRouterParam(event, "id"));
  if (!Number.isFinite(id)) throw createError({ statusCode: 400 });

  const query = getQuery(event);
  const page = Math.max(1, Number(query.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 50)));

  const rows = await db
    .select()
    .from(schema.workerTaskEvents)
    .where(
      eq(
        sql`(${schema.workerTaskEvents.summary}->>'serpKeywordId')::int`,
        id,
      ),
    )
    .orderBy(desc(schema.workerTaskEvents.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    rows: rows.map((row) => {
      const summary = row.summary as {
        cost?: number;
        resultCount?: number;
        providerTaskId?: string | null;
      } | null;
      return {
        id: row.id,
        createdAt: normalizeDate(row.createdAt),
        status: row.status,
        cost: summary?.cost ?? null,
        resultCount: summary?.resultCount ?? null,
        providerTaskId: summary?.providerTaskId ?? null,
      };
    }),
    page,
    pageSize,
  };
});
