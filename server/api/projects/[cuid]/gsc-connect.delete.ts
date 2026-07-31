import { defineEventHandler, getRouterParams } from "h3";
import { auth } from "#server/utils/auth";
import { disconnectProjectGscAccount } from "#server/services/gsc/sync-overview";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event) as { cuid: string };

  return disconnectProjectGscAccount({
    projectCuid: cuid,
    userId: session.user.id,
  });
});
