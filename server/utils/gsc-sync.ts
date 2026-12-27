import { queues } from "#server/workers/queues";
import type { GscBackfillRange } from "#server/utils/gsc-backfill-windows";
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

/** Priority of the newest window; also that of jobs queued without windows. */
const GSC_BACKFILL_PRIORITY = 10;

/**
 * One job per level and window. All levels of the newest window are added
 * before any older one, and the priority rises with the window's age (a lower
 * number runs first), so the newest months of every property precede the older
 * months of every property.
 */
export async function enqueueGscBackfill(args: {
  projectGscPropertyId: number;
  projectId: number;
  windows: GscBackfillRange[];
  syncJobIds: Record<GscLevel, number>;
}) {
  const count = args.windows.length;

  for (const [index, range] of args.windows.entries()) {
    for (const level of GSC_BACKFILL_LEVELS) {
      await queues.gscBackfill.add(
        `${args.projectGscPropertyId}-${level}-${index}`,
        {
          projectGscPropertyId: args.projectGscPropertyId,
          projectId: args.projectId,
          level,
          syncJobId: args.syncJobIds[level],
          window: { index, count, ...range },
        },
        // Deliberate override. Retry and retention come from the gsc-backfill
        // queue's defaultJobOptions (server/workers/queues.ts). `priority` is
        // ordering, not policy.
        { priority: GSC_BACKFILL_PRIORITY + index },
      );
    }
  }
}

export async function enqueueGscIncremental(args: {
  projectGscPropertyId: number;
  projectId: number;
  /** Optional inclusive start date (YYYY-MM-DD) for catch-up runs. */
  startDate?: string;
  /** Optional inclusive end date (YYYY-MM-DD) for catch-up runs. */
  endDate?: string;
  /** Optional lookback window in days when startDate is not set. */
  windowDays?: number;
  triggeredBy?: string;
}) {
  const isCatchUp = Boolean(
    args.startDate !== undefined ||
      args.endDate !== undefined ||
      (args.windowDays !== undefined && args.windowDays !== 5),
  );
  const jobName = isCatchUp
    ? `${args.projectGscPropertyId}-incremental-catchup-${args.startDate ?? `${args.windowDays ?? 5}d`}-${args.endDate ?? "today"}`
    : `${args.projectGscPropertyId}-incremental`;

  await queues.gscIncremental.add(
    jobName,
    {
      projectGscPropertyId: args.projectGscPropertyId,
      projectId: args.projectId,
      ...(args.startDate !== undefined ? { startDate: args.startDate } : {}),
      ...(args.endDate !== undefined ? { endDate: args.endDate } : {}),
      ...(args.windowDays !== undefined ? { windowDays: args.windowDays } : {}),
      ...(args.triggeredBy !== undefined
        ? { triggeredBy: args.triggeredBy }
        : {}),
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
