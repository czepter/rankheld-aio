import { createId } from "@paralleldrive/cuid2";
import { and, eq } from "drizzle-orm";
import { getQuery, sendRedirect } from "h3";

import { db } from "#server/db";
import { gscConnections, projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import {
  encryptToken,
  getOAuthClient,
  verifyOAuthState,
} from "#server/utils/gsc-oauth";

function appRedirect(path: string) {
  const baseUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";
  return new URL(path, baseUrl).toString();
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    return sendRedirect(event, appRedirect("/login?gsc=auth-required"));
  }

  const { code, state, error } = getQuery(event);
  if (typeof error === "string" && error) {
    return sendRedirect(
      event,
      appRedirect(`/dashboard?gsc=${encodeURIComponent(error)}`),
    );
  }
  if (typeof code !== "string" || typeof state !== "string") {
    throw createError({
      statusCode: 400,
      message: "Missing OAuth code or state",
    });
  }

  const { projectCuid, onboarding, returnTo } = verifyOAuthState(state);
  const projectRows = await db
    .select()
    .from(projects)
    .where(
      and(eq(projects.cuid, projectCuid), eq(projects.userId, session.user.id)),
    )
    .limit(1);
  const project = projectRows[0];

  if (!project) {
    throw createError({ statusCode: 404, message: "Project not found" });
  }

  const oauthClient = await getOAuthClient();
  const { tokens } = await oauthClient.getToken(code);
  oauthClient.setCredentials(tokens);

  if (!tokens.access_token || !tokens.refresh_token) {
    const missingRefreshPath =
      returnTo === "settings-syncs"
        ? `/project/${project.cuid}/settings/syncs?gsc=missing-refresh-token`
        : `/project/${project.cuid}?gsc=missing-refresh-token`;
    return sendRedirect(event, appRedirect(missingRefreshPath));
  }

  const connectionRows = await db
    .insert(gscConnections)
    .values({
      cuid: createId(),
      userId: session.user.id,
      googleAccountEmail: session.user.email,
      accessTokenEncrypted: await encryptToken(tokens.access_token),
      refreshTokenEncrypted: await encryptToken(tokens.refresh_token),
      scopes: (tokens.scope ?? "").split(/\s+/).filter(Boolean),
      expiresAt: new Date(tokens.expiry_date ?? Date.now() + 3600_000),
    })
    .returning();
  const connection = connectionRows[0];

  if (!connection) {
    throw createError({
      statusCode: 500,
      message: "Failed to save GSC connection",
    });
  }

  return sendRedirect(
    event,
    appRedirect(
      `/project/${project.cuid}/gsc-select?connectionId=${connection.id}${
        onboarding ? "&onboarding=1" : ""
      }${returnTo ? `&returnTo=${encodeURIComponent(returnTo)}` : ""}`,
    ),
  );
});
