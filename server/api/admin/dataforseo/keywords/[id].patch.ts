import { requireAdmin } from "~~/server/utils/require-admin";
import { setSerpKeywordActive } from "#server/services/admin/dataforseo";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  const id = Number(getRouterParam(event, "id"));
  if (!Number.isFinite(id)) throw createError({ statusCode: 400 });

  const body = await readBody<{ active: boolean }>(event);
  if (typeof body?.active !== "boolean") {
    throw createError({ statusCode: 400, message: "active must be boolean" });
  }

  const updated = await setSerpKeywordActive(id, body.active);
  if (!updated) throw createError({ statusCode: 404 });

  return { ok: true };
});
