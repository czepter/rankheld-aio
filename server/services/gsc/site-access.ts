import type { GscConnectionRow } from "#server/repositories/gsc-connection.repo";
import { componentLogger } from "#server/infra/logger";
import { ServiceError } from "#server/services/errors";
import { fetchSites, type GscSite } from "#server/services/gsc/connections";
import {
  classifyGscRequestError,
  isGscReauthorizationRequiredError,
} from "#server/workers/lib/gsc-client";

const log = componentLogger("gscSiteAccess");

export type SiteAccess =
  { site: GscSite } | { refused: "no_access" | "reauth_required" };

/**
 * Asks Google whether the connection's account has verified access to a
 * property. Nothing the client sends or the database holds is proof of that.
 * Throws a 503 when Google cannot be asked.
 */
export async function checkSiteAccess(
  connection: Pick<
    GscConnectionRow,
    "accessTokenEncrypted" | "refreshTokenEncrypted"
  >,
  siteUrl: string,
): Promise<SiteAccess> {
  try {
    const site = (await fetchSites(connection)).find(
      (candidate) => candidate.siteUrl === siteUrl && candidate.verified,
    );
    return site ? { site } : { refused: "no_access" };
  } catch (error) {
    if (isGscReauthorizationRequiredError(classifyGscRequestError(error))) {
      return { refused: "reauth_required" };
    }
    log.warn({ err: error }, "could not check access to a property");
    throw new ServiceError(503, "Search Console is not reachable");
  }
}
