import { createError, defineEventHandler } from "h3";

import { countProjectsForUser } from "#server/services/projects/count";
import { auth } from "#server/utils/auth";

// Lightweight project lookup for the onboarding redirect. Kept separate from
// index.get.ts (which does heavy metric joins) so the auth middleware can run
// this on every authenticated page load cheaply. A user owns at most a handful
// of projects, so selecting ids and counting them is inexpensive.
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const count = await countProjectsForUser(session.user.id);
  return { count };
});
