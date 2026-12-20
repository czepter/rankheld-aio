import * as bingConnectionRepo from "#server/repositories/bing-connection.repo";
import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import { BingClientError } from "#server/services/bing/errors";
import { ServiceError } from "#server/services/errors";
import { findProjectAccessOrNull } from "#server/services/projects/access";
import { matchBingSite } from "#server/utils/bing-site-match";

import { createBingTransportForConnection } from "./token";

export type BingSite = { siteUrl: string; verified: boolean };

/**
 * What a failed Bing call means to the caller of a connect-time service: a
 * refused grant is something the user can fix (422), everything else is Bing
 * or the network (502, or 429 when throttled). No Bing text is passed on.
 */
export function bingErrorToServiceError(error: unknown): never {
  if (error instanceof BingClientError) {
    if (error.code === "AUTH_ERROR") {
      throw new ServiceError(
        422,
        "Bing authorization expired. Reconnect Bing Webmaster Tools.",
        { code: "bing_reauth_required" },
      );
    }
    if (error.code === "RATE_LIMIT") {
      throw new ServiceError(429, "Bing is busy. Try again in a minute.", {
        code: "bing_rate_limited",
      });
    }
    throw new ServiceError(502, "Bing could not be reached.", {
      code: "bing_unavailable",
    });
  }
  throw error;
}

/** The sites the connection's Bing account can see right now. */
export async function fetchBingSites(
  connection: bingConnectionRepo.BingConnectionRow,
): Promise<BingSite[]> {
  try {
    const transport = await createBingTransportForConnection(connection);
    const sites = await transport.getUserSites();
    return sites.map((site) => ({
      siteUrl: site.siteUrl,
      verified: site.verified,
    }));
  } catch (error) {
    return bingErrorToServiceError(error);
  }
}

/** A project holds one Bing site; connecting a second needs `allowExisting`. */
export async function assertProjectHasNoBingSite(
  projectId: number,
  options: { allowExisting?: boolean } = {},
): Promise<void> {
  const existing = await bingSiteRepo.findByProjectId(projectId);
  if (existing && !options.allowExisting) {
    throw new ServiceError(409, "Bing Webmaster Tools already connected");
  }
}

export async function listBingConnectionSites(
  userId: string,
  connectionId: number,
  projectCuid: string | undefined,
): Promise<{ sites: BingSite[]; suggestedSiteUrl: string | null }> {
  const connection = await bingConnectionRepo.findByIdForUser(
    connectionId,
    userId,
  );
  if (!connection) throw new ServiceError(404, "Bing connection not found");

  const sites = await fetchBingSites(connection);

  let suggestedSiteUrl: string | null = null;
  if (projectCuid) {
    const project = await findProjectAccessOrNull(
      userId,
      projectCuid,
      "google.connect",
    );
    if (project?.rootUrl) {
      suggestedSiteUrl = matchBingSite(sites, project.rootUrl)?.siteUrl ?? null;
    }
  }
  return { sites, suggestedSiteUrl };
}
