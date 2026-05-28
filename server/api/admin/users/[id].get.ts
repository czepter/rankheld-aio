import { eq } from "drizzle-orm";

import { db, schema } from "~~/server/db";
import { requireAdmin } from "~~/server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing id" });
  }

  const row = await db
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
    .where(eq(schema.user.id, id))
    .limit(1);

  if (!row[0]) {
    throw createError({ statusCode: 404, statusMessage: "Not found" });
  }

  const u = row[0];
  return {
    ...u,
    bannedAt: u.bannedAt ? u.bannedAt.getTime() : null,
    createdAt: u.createdAt.getTime(),
  };
});
