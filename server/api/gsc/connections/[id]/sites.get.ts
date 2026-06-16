import { and, eq } from "drizzle-orm";
import { getQuery, getRouterParams } from "h3";

import { db } from "#server/db";
import { gscConnections, projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import { decryptToken, getOAuthClient } from "#server/utils/gsc-oauth";
import { findMatchingGscSite, gscPropertyType } from "#server/utils/gsc-sync";

interface GscSitesListResponse {
  siteEntry?: Array<{
    siteUrl?: string;
    permissionLevel?: string;
  }>;
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { id } = getRouterParams(event);
  const connectionId = Number(id);
  if (!Number.isInteger(connectionId)) {
    throw createError({ statusCode: 400, message: "Invalid connection id" });
  }

  const connectionRows = await db
    .select()
    .from(gscConnections)
    .where(eq(gscConnections.id, connectionId))
    .limit(1);
  const connection = connectionRows[0];

  if (!connection || connection.userId !== session.user.id) {
    throw createError({ statusCode: 404, message: "GSC connection not found" });
  }

  const oauthClient = await getOAuthClient();
  oauthClient.setCredentials({
    access_token: await decryptToken(connection.accessTokenEncrypted),
    refresh_token: await decryptToken(connection.refreshTokenEncrypted),
  });

  const response = await oauthClient.request<GscSitesListResponse>({
    url: "https://www.googleapis.com/webmasters/v3/sites",
  });

  const sites = (response.data.siteEntry ?? [])
    .filter((site) => site.siteUrl)
    .map((site) => ({
      siteUrl: site.siteUrl!,
      permissionLevel: site.permissionLevel ?? "unknown",
      propertyType: gscPropertyType(site.siteUrl!),
      verified: site.permissionLevel !== "siteUnverifiedUser",
    }));

  // Best-fit preselection: if a (user-owned) project is supplied, match its
  // rootUrl against the available verified properties via findMatchingGscSite.
  let suggestedSiteUrl: string | null = null;
  const { projectCuid } = getQuery(event);
  if (typeof projectCuid === "string" && projectCuid) {
    const projectRows = await db
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.cuid, projectCuid),
          eq(projects.userId, session.user.id),
        ),
      )
      .limit(1);
    const rootUrl = projectRows[0]?.rootUrl;
    if (rootUrl) {
      suggestedSiteUrl = findMatchingGscSite(sites, rootUrl)?.siteUrl ?? null;
    }
  }

  return { sites, suggestedSiteUrl };
});
