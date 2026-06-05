import { and, desc, eq } from "drizzle-orm";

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

  const query = getQuery(event);
  const page = Math.max(1, Number(query.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 50)));
  const taskName =
    typeof query.taskName === "string" && query.taskName.trim()
      ? query.taskName.trim()
      : null;
  const eventType =
    typeof query.eventType === "string" && query.eventType.trim()
      ? query.eventType.trim()
      : null;
  const status =
    typeof query.status === "string" && query.status.trim()
      ? query.status.trim()
      : null;
  const source =
    typeof query.source === "string" && query.source.trim()
      ? query.source.trim()
      : null;

  const filters = [
    taskName ? eq(schema.workerTaskEvents.taskName, taskName) : undefined,
    eventType ? eq(schema.workerTaskEvents.eventType, eventType) : undefined,
    status ? eq(schema.workerTaskEvents.status, status) : undefined,
    source ? eq(schema.workerTaskEvents.source, source) : undefined,
  ].filter(Boolean);

  const whereClause = filters.length > 0 ? and(...filters) : undefined;

  const rows = await db
    .select()
    .from(schema.workerTaskEvents)
    .where(whereClause)
    .orderBy(desc(schema.workerTaskEvents.createdAt))
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  return {
    rows: rows.map((row) => ({
      ...row,
      createdAt: normalizeDate(row.createdAt),
    })),
    page,
    pageSize,
  };
});
