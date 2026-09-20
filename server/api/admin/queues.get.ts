import { getQueueSummaries } from "~~/server/utils/queue-summary";
import { requireAdmin } from "~~/server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  return {
    queues: await getQueueSummaries(),
  };
});
