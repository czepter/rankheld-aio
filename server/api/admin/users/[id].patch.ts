import {
  createError,
  defineEventHandler,
  getRouterParam,
  readValidatedBody,
} from "h3";
import { z } from "zod";

import { updateUser } from "#server/services/admin/users";
import { requireAdmin } from "#server/utils/require-admin";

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

  return updateUser(id, body.data);
});
