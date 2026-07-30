import { getAdminStats } from "#server/services/admin/stats";
import { requireAdmin } from "~~/server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  return getAdminStats();
});
