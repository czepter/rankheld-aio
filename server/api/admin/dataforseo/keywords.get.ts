import { requireAdmin } from "~~/server/utils/require-admin";
import { listDataForSeoKeywords } from "#server/services/admin/dataforseo";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  return { keywords: await listDataForSeoKeywords() };
});
