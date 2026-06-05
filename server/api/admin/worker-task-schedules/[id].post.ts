import { triggerWorkerTaskSchedule } from "~~/server/utils/worker-task-schedules";
import { requireAdmin } from "~~/server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const id = getRouterParam(event, "id");

  return await triggerWorkerTaskSchedule(id ?? "");
});
