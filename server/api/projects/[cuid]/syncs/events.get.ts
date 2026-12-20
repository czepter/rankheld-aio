import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";
import { auth } from "#server/utils/auth";
import { requireProjectAccess } from "#server/services/projects/access";
import { listProjectSyncEvents } from "#server/services/gsc/sync-overview";

function parsePositiveInt(value: unknown) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event) as { cuid: string };
  const query = getQuery(event);
  const project = await requireProjectAccess(
    session.user.id,
    cuid,
    "project.read",
  );

  const requestedLimit = parsePositiveInt(query.limit) ?? 25;
  return listProjectSyncEvents({
    projectId: project.id,
    cursor: parsePositiveInt(query.cursor) ?? null,
    limit: Math.min(requestedLimit, 100),
  });
});
