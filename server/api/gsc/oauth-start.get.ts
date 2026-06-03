import { and, eq } from "drizzle-orm";
import { getQuery, sendRedirect } from "h3";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import { createOAuthState, getOAuthClient } from "#server/utils/gsc-oauth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { projectCuid } = getQuery(event);
  if (typeof projectCuid !== "string" || !projectCuid) {
    throw createError({ statusCode: 400, message: "projectCuid is required" });
  }

  const projectRows = await db
    .select()
    .from(projects)
    .where(
      and(eq(projects.cuid, projectCuid), eq(projects.userId, session.user.id)),
    )
    .limit(1);

  if (!projectRows[0]) {
    throw createError({ statusCode: 404, message: "Project not found" });
  }

  const client = getOAuthClient();
  const state = createOAuthState(projectCuid);
  const url = client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    state,
    scope: [
      "https://www.googleapis.com/auth/webmasters.readonly",
      "https://www.googleapis.com/auth/userinfo.email",
    ],
  });

  return sendRedirect(event, url);
});
