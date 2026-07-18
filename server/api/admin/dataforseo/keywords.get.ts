import { requireAdmin } from "~~/server/utils/require-admin";
import { listDataForSeoKeywords } from "~~/server/utils/dataforseo-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  return { keywords: await listDataForSeoKeywords() };
});
