import * as gscConnectionRepo from "#server/repositories/gsc-connection.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import { ServiceError } from "#server/services/errors";
import { findProjectAccessOrNull } from "#server/services/projects/access";
import { decryptToken, getOAuthClient } from "#server/utils/gsc-oauth";
import { findMatchingGscSite, gscPropertyType } from "#server/utils/gsc-sync";

interface GscSitesListResponse {
  siteEntry?: Array<{
    siteUrl?: string;
    permissionLevel?: string;
  }>;
}

export type GscSite = {
  siteUrl: string;
  permissionLevel: string;
  propertyType: string;
  verified: boolean;
};

/** The Search Console sites the connection's Google account can see now. */
export async function fetchSites(
  connection: Pick<
    gscConnectionRepo.GscConnectionRow,
    "accessTokenEncrypted" | "refreshTokenEncrypted"
  >,
): Promise<GscSite[]> {
  const oauthClient = await getOAuthClient();
  oauthClient.setCredentials({
    access_token: await decryptToken(connection.accessTokenEncrypted),
    refresh_token: await decryptToken(connection.refreshTokenEncrypted),
  });

  const response = await oauthClient.request<GscSitesListResponse>({
    url: "https://www.googleapis.com/webmasters/v3/sites",
  });

  return (response.data.siteEntry ?? [])
    .filter((site) => site.siteUrl)
    .map((site) => ({
      siteUrl: site.siteUrl!,
      permissionLevel: site.permissionLevel ?? "unknown",
      propertyType: gscPropertyType(site.siteUrl!),
      verified: site.permissionLevel !== "siteUnverifiedUser",
    }));
}

/**
 * Moved from server/api/gsc/connections/[id]/sites.get.ts (sub-project 5,
 * workers-onto-service-layer). Preserves the token lifecycle exactly: the
 * connection is looked up unscoped-by-user (matching the adapter's own
 * post-fetch `connection.userId !== userId` check rather than a WHERE
 * clause — see gsc-connection.repo.ts's `findById` doc comment), then both
 * `accessTokenEncrypted`/`refreshTokenEncrypted` are decrypted with the same
 * `decryptToken` calls, in the same order, before being handed to the OAuth
 * client. No token value is ever returned from this function.
 */
export async function listGscConnectionSites(
  userId: string,
  connectionId: number,
  projectCuid: string | undefined,
): Promise<{
  sites: GscSite[];
  suggestedSiteUrl: string | null;
  /** Months stored for the project's property, to preselect on a reconnect. */
  backfillMonths: number | null;
}> {
  const connection = await gscConnectionRepo.findById(connectionId);

  if (!connection || connection.userId !== userId) {
    throw new ServiceError(404, "GSC connection not found");
  }

  const sites = await fetchSites(connection);

  // Best-fit preselection: if a (user-owned) project is supplied, match its
  // rootUrl against the available verified properties via findMatchingGscSite.
  let suggestedSiteUrl: string | null = null;
  let backfillMonths: number | null = null;
  if (projectCuid) {
    const project = await findProjectAccessOrNull(
      userId,
      projectCuid,
      "google.connect",
    );
    const rootUrl = project?.rootUrl;
    if (rootUrl) {
      suggestedSiteUrl = findMatchingGscSite(sites, rootUrl)?.siteUrl ?? null;
    }
    if (project) {
      const [property] = await gscPropertyRepo.findAllByProjectId(project.id);
      backfillMonths = property?.backfillMonths ?? null;
    }
  }

  return { sites, suggestedSiteUrl, backfillMonths };
}
