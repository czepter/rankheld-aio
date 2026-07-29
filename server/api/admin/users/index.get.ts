import { listAdminUsers } from "#server/services/admin/stats";
import { requireAdmin } from "~~/server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const q = getQuery(event);
  const page = Math.max(1, Number(q.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Number(q.pageSize ?? 20)));
  const search = typeof q.q === "string" ? q.q.trim() : "";

  return listAdminUsers({ page, pageSize, search });
});
