import { queues } from "#server/workers/queues";
import type { GscLevel } from "~~/shared/types/gsc";

export const GSC_BACKFILL_LEVELS: GscLevel[] = [
  "daily",
  "daily_query",
  "daily_page",
  "daily_query_page",
  "daily_country",
  "daily_query_country",
  "daily_page_country",
];

export async function enqueueGscBackfill(args: {
  projectGscPropertyId: number;
  projectId: number;
}) {
  for (const level of GSC_BACKFILL_LEVELS) {
    await queues.gscBackfill.add(
      `${args.projectGscPropertyId}-${level}`,
      {
        projectGscPropertyId: args.projectGscPropertyId,
        projectId: args.projectId,
        level,
      },
      {
        attempts: 3,
        backoff: { type: "exponential", delay: 2000 },
        priority: 10,
      },
    );
  }
}

function hostnameFromUrl(value: string) {
  try {
    return new URL(value).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return value
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .replace(/\/.*$/, "")
      .toLowerCase();
  }
}

function hostnameFromGscSite(siteUrl: string) {
  if (siteUrl.startsWith("sc-domain:")) {
    return siteUrl
      .slice("sc-domain:".length)
      .replace(/^www\./, "")
      .toLowerCase();
  }
  return hostnameFromUrl(siteUrl);
}

export function findMatchingGscSite(
  sites: Array<{ siteUrl?: string | null; permissionLevel?: string | null }>,
  rootUrl: string,
) {
  const rootHost = hostnameFromUrl(rootUrl);
  const verifiedSites = sites.filter(
    (site) =>
      site.siteUrl &&
      site.permissionLevel &&
      site.permissionLevel !== "siteUnverifiedUser",
  );

  return (
    verifiedSites.find(
      (site) => hostnameFromGscSite(site.siteUrl!) === rootHost,
    ) ??
    verifiedSites.find((site) =>
      rootHost.endsWith(hostnameFromGscSite(site.siteUrl!)),
    ) ??
    null
  );
}

export function gscPropertyType(siteUrl: string) {
  return siteUrl.startsWith("sc-domain:") ? "domain" : "url-prefix";
}
