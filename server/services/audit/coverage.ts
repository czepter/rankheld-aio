/**
 * Who may be crawled: only hosts of the Search Console property the project is
 * connected to, and only while Google confirms the connection's access to it.
 * Access that was there when the property was connected can be gone by now.
 */

import * as propertyRepo from "#server/repositories/gsc-property.repo";
import { ServiceError } from "#server/services/errors";
import { checkSiteAccess } from "#server/services/gsc/site-access";

import type { AuditHostRefusal } from "~~/shared/types/audit";

const DOMAIN_PREFIX = "sc-domain:";

function hostOf(value: string): string | null {
  try {
    return new URL(value).hostname.replace(/\.$/, "");
  } catch {
    return null;
  }
}

/**
 * A domain property covers its domain and every subdomain, a URL-prefix
 * property its one host.
 */
export function propertyCovers(propertyUrl: string, host: string): boolean {
  if (propertyUrl.startsWith(DOMAIN_PREFIX)) {
    const domain = hostOf(`http://${propertyUrl.slice(DOMAIN_PREFIX.length)}`);
    return domain !== null && (host === domain || host.endsWith(`.${domain}`));
  }
  return hostOf(propertyUrl) === host;
}

export type CrawlProperty = { propertyUrl: string };

/**
 * The project's property, or `null` without a live connection that can see it.
 * Throws a 503 when Google cannot be asked.
 */
export async function loadCrawlProperty(
  projectId: number,
): Promise<CrawlProperty | null> {
  const property = await propertyRepo.findByProjectIdWithConnection(projectId);
  const connection = property?.gscConnection;
  if (
    !property ||
    !connection ||
    connection.reauthRequiredAt ||
    connection.userId !== property.project?.userId
  ) {
    return null;
  }

  const access = await checkSiteAccess(connection, property.propertyUrl);
  return "site" in access ? { propertyUrl: property.propertyUrl } : null;
}

export type HostRefusal = {
  reason: AuditHostRefusal;
  host: string;
  propertyUrl: string | null;
};

export function refusalFor(
  property: CrawlProperty | null,
  host: string,
): HostRefusal | null {
  if (!property) return { reason: "no_property", host, propertyUrl: null };
  return propertyCovers(property.propertyUrl, host)
    ? null
    : { reason: "host_not_covered", host, propertyUrl: property.propertyUrl };
}

/** Throws the 422 the start form explains. */
export async function assertCrawlAllowed(
  projectId: number,
  url: string,
): Promise<void> {
  const refusal = refusalFor(
    await loadCrawlProperty(projectId),
    new URL(url).hostname,
  );
  if (refusal) {
    throw new ServiceError(422, "AUDIT_HOST_NOT_ALLOWED", refusal);
  }
}
