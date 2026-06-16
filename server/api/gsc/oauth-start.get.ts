import { and, eq } from "drizzle-orm";
import { getQuery, sendRedirect } from "h3";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import { createOAuthState, getOAuthClient } from "#server/utils/gsc-oauth";
import { assertProjectHasNoGscAccount } from "#server/utils/project-gsc-sync";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { projectCuid, onboarding, returnTo } = getQuery(event);
  if (typeof projectCuid !== "string" || !projectCuid) {
    throw createError({ statusCode: 400, message: "projectCuid is required" });
  }
  const isOnboarding = onboarding === "1";
  const safeReturnTo =
    returnTo === "settings-syncs" ? "settings-syncs" : undefined;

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
  await assertProjectHasNoGscAccount(projectRows[0].id, {
    allowExisting: safeReturnTo === "settings-syncs",
  });

  const client = await getOAuthClient();
  const state = createOAuthState(projectCuid, {
    onboarding: isOnboarding,
    returnTo: safeReturnTo,
  });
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
