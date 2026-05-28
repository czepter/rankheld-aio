import { eq } from "drizzle-orm";
import { z } from "zod";

import { db, schema } from "~~/server/db";
import { requireAdmin } from "~~/server/utils/require-admin";

const bodySchema = z
  .object({
    name: z.string().min(1).max(64).optional(),
    email: z.string().email().optional(),
    role: z.enum(["user", "admin"]).optional(),
    ban: z.boolean().optional(),
    unban: z.boolean().optional(),
  })
  .strict();

export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing id" });
  }

  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  const updates: Record<string, unknown> = { updatedAt: new Date() };
  if (body.data.name !== undefined) updates.name = body.data.name;
  if (body.data.email !== undefined) updates.email = body.data.email;
  if (body.data.role !== undefined) updates.role = body.data.role;
  if (body.data.ban) updates.bannedAt = new Date();
  if (body.data.unban) updates.bannedAt = null;

  if (Object.keys(updates).length === 1) {
    // only updatedAt — nothing meaningful changed
    return { ok: true };
  }

  await db.update(schema.user).set(updates).where(eq(schema.user.id, id));

  return { ok: true };
});
