import { createError, defineEventHandler, getQuery, getRouterParam } from "h3";

import { listSerpKeywordTasks } from "#server/services/admin/worker-task-events";
import { requireAdmin } from "#server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);

  const id = Number(getRouterParam(event, "id"));
  if (!Number.isFinite(id)) throw createError({ statusCode: 400 });

  const query = getQuery(event);

  return listSerpKeywordTasks(id, {
    page: Number(query.page ?? 1),
    pageSize: Number(query.pageSize ?? 50),
  });
});
