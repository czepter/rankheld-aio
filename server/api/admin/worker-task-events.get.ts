import { defineEventHandler, getQuery } from "h3";

import { listWorkerTaskEvents } from "#server/services/admin/worker-task-events";
import { requireAdmin } from "#server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const query = getQuery(event);
  const taskName =
    typeof query.taskName === "string" && query.taskName.trim()
      ? query.taskName.trim()
      : null;
  const eventType =
    typeof query.eventType === "string" && query.eventType.trim()
      ? query.eventType.trim()
      : null;
  const status =
    typeof query.status === "string" && query.status.trim()
      ? query.status.trim()
      : null;
  const source =
    typeof query.source === "string" && query.source.trim()
      ? query.source.trim()
      : null;

  return listWorkerTaskEvents({
    page: Number(query.page ?? 1),
    pageSize: Number(query.pageSize ?? 50),
    taskName,
    eventType,
    status,
    source,
  });
});
