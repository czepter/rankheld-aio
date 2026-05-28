import { count, desc, like, or } from "drizzle-orm";

import { db, schema } from "~~/server/db";
import { requireAdmin } from "~~/server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const q = getQuery(event);
  const page = Math.max(1, Number(q.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(q.pageSize ?? 20)));
  const search = typeof q.q === "string" ? q.q.trim() : "";

  const whereClause = search
    ? or(
        like(schema.user.email, `%${search}%`),
        like(schema.user.name, `%${search}%`),
      )
    : undefined;

  const [rowsQ, totalQ] = await Promise.all([
    db
      .select({
        id: schema.user.id,
        name: schema.user.name,
        email: schema.user.email,
        emailVerified: schema.user.emailVerified,
        role: schema.user.role,
        bannedAt: schema.user.bannedAt,
        createdAt: schema.user.createdAt,
      })
      .from(schema.user)
      .where(whereClause)
      .orderBy(desc(schema.user.createdAt))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ c: count() }).from(schema.user).where(whereClause),
  ]);

  return {
    rows: rowsQ.map((r) => ({
      ...r,
      bannedAt: r.bannedAt ? r.bannedAt.getTime() : null,
      createdAt: r.createdAt.getTime(),
    })),
    total: totalQ[0]?.c ?? 0,
    page,
    pageSize,
  };
});
