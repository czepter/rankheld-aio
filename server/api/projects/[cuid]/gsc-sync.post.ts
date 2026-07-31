import { defineEventHandler, getRouterParams } from "h3";
import { auth } from "#server/utils/auth";
import { queueProjectGscBackfillForProject } from "#server/services/gsc/sync-overview";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event) as { cuid: string };

  const result = await queueProjectGscBackfillForProject({
    projectCuid: cuid,
    userId: session.user.id,
  });

  return {
    queued: true,
    queuedProperties: result.queuedProperties,
  };
});
