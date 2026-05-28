import { eq } from "drizzle-orm";

import { db, schema } from "~~/server/db";
import { requireAdmin } from "~~/server/utils/require-admin";

export default defineEventHandler(async (event) => {
  const adminSession = await requireAdmin(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing id" });
  }
  if (id === adminSession.user.id) {
    throw createError({
      statusCode: 400,
      statusMessage: "Cannot delete yourself",
    });
  }

  // FK cascades from session/account on delete.
  const rows = await db
    .delete(schema.user)
    .where(eq(schema.user.id, id))
    .returning({ id: schema.user.id });

  if (rows.length === 0) {
    throw createError({ statusCode: 404, statusMessage: "Not found" });
  }

  return { ok: true };
});
