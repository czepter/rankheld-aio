import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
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

  const rows = await db
    .select()
    .from(projects)
    .where(eq(projects.userId, session.user.id));

  return { count: rows.length };
});
