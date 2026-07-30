import { requireAdmin } from "~~/server/utils/require-admin";
import { getDataForSeoSpendSummary } from "#server/services/admin/dataforseo";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  return getDataForSeoSpendSummary();
});
