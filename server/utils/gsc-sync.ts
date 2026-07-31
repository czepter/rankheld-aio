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
      // Deliberate override. Retry and retention come from the gsc-backfill
      // queue's defaultJobOptions (server/workers/queues.ts). `priority` is
      // ordering, not policy: onboarding a new property outranks the routine
      // incremental syncs, so it is kept here.
      { priority: 10 },
    );
  }
}

export async function enqueueGscIncremental(args: {
  projectGscPropertyId: number;
  projectId: number;
}) {
  await queues.gscIncremental.add(
    `${args.projectGscPropertyId}-incremental`,
    {
      projectGscPropertyId: args.projectGscPropertyId,
      projectId: args.projectId,
    },
    // Deliberate override, as above: policy from the queue, ordering here.
    { priority: 5 },
  );
}

type GscSiteCandidate = {
  siteUrl?: string | null;
  permissionLevel?: string | null;
};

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

function isDomainProperty(siteUrl: string) {
  return siteUrl.startsWith("sc-domain:");
}

export function findMatchingGscSite(
  sites: GscSiteCandidate[],
  rootUrl: string,
) {
  const rootHost = hostnameFromUrl(rootUrl);
  const verifiedSites = sites.filter(
    (site) =>
      site.siteUrl &&
      site.permissionLevel &&
      site.permissionLevel !== "siteUnverifiedUser",
  );
  const domainSites = verifiedSites.filter((site) =>
    isDomainProperty(site.siteUrl!),
  );
  const urlPrefixSites = verifiedSites.filter(
    (site) => !isDomainProperty(site.siteUrl!),
  );

  const findExactMatch = (candidates: GscSiteCandidate[]) =>
    candidates.find((site) => hostnameFromGscSite(site.siteUrl!) === rootHost);
  const findParentMatch = (candidates: GscSiteCandidate[]) =>
    candidates.find((site) =>
      rootHost.endsWith(hostnameFromGscSite(site.siteUrl!)),
    );

  return (
    findExactMatch(domainSites) ??
    findExactMatch(urlPrefixSites) ??
    findParentMatch(domainSites) ??
    findParentMatch(urlPrefixSites) ??
    null
  );
}

export function gscPropertyType(siteUrl: string) {
  return siteUrl.startsWith("sc-domain:") ? "domain" : "url-prefix";
}
