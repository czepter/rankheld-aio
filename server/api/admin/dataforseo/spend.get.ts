import { requireAdmin } from "~~/server/utils/require-admin";
import { getDataForSeoSpendSummary } from "~~/server/utils/dataforseo-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  return getDataForSeoSpendSummary();
});
