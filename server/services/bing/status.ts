import * as bingCrawlDailyRepo from "#server/repositories/bing-crawl-daily.repo";
import * as bingLinkCountRepo from "#server/repositories/bing-link-count.repo";
import * as bingPageWeeklyRepo from "#server/repositories/bing-page-weekly.repo";
import * as bingQueryWeeklyRepo from "#server/repositories/bing-query-weekly.repo";
import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import * as bingSyncRunRepo from "#server/repositories/bing-sync-run.repo";
import * as bingTrafficDailyRepo from "#server/repositories/bing-traffic-daily.repo";
import { requireProjectAccess } from "#server/services/projects/access";

import { isBingConfigured } from "./config";

export type BingGate = "missing" | "reauth" | "ok";

/**
 * `missing`: no site, or its connection is gone. `reauth`: the connection was
 * refused and needs the user. `ok`: syncs run.
 */
export function gateOfBingSite(
  source: {
    connection: { reauthRequiredAt: Date | null } | null;
  } | null,
): BingGate {
  if (!source?.connection) return "missing";
  return source.connection.reauthRequiredAt ? "reauth" : "ok";
}

export type BingDatasetStatus = {
  dataset: string;
  status: string;
  completedAt: string | null;
  rowsWritten: number;
  errorCode: string | null;
};

export type BingStatus = {
  configured: boolean;
  connected: boolean;
  site: { url: string; canSubmit: boolean | null } | null;
  connection: { id: number; accountEmail: string } | null;
  gate: BingGate;
  reauthRequiredAt: string | null;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  datasets: BingDatasetStatus[];
  dataThrough: {
    traffic: string | null;
    queries: string | null;
    pages: string | null;
    crawl: string | null;
    links: string | null;
  };
};

const NO_DATA = {
  traffic: null,
  queries: null,
  pages: null,
  crawl: null,
  links: null,
};

export async function getBingStatus(
  userId: string,
  projectCuid: string,
): Promise<BingStatus> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const configured = isBingConfigured();
  const found = await bingSiteRepo.findByProjectIdWithConnection(project.id);

  if (!found) {
    return {
      configured,
      connected: false,
      site: null,
      connection: null,
      gate: "missing",
      reauthRequiredAt: null,
      lastSyncAt: null,
      lastSyncStatus: null,
      datasets: [],
      dataThrough: NO_DATA,
    };
  }

  const { site, connection } = found;
  const [runs, traffic, queries, pages, crawl, links] = await Promise.all([
    bingSyncRunRepo.listLatestByDataset(site.id),
    bingTrafficDailyRepo.coverage(site.id),
    bingQueryWeeklyRepo.coverage(site.id),
    bingPageWeeklyRepo.coverage(site.id),
    bingCrawlDailyRepo.latest(site.id),
    bingLinkCountRepo.latestCapturedOn(site.id),
  ]);

  return {
    configured,
    connected: true,
    site: { url: site.siteUrl, canSubmit: site.canSubmit },
    connection: connection
      ? { id: connection.id, accountEmail: connection.accountEmail }
      : null,
    gate: gateOfBingSite(found),
    reauthRequiredAt: connection?.reauthRequiredAt?.toISOString() ?? null,
    lastSyncAt: site.lastSyncAt?.toISOString() ?? null,
    lastSyncStatus: site.lastSyncStatus ?? null,
    datasets: runs.map((run) => ({
      dataset: run.dataset,
      status: run.status,
      completedAt: run.completedAt?.toISOString() ?? null,
      rowsWritten: run.rowsWritten,
      errorCode: run.errorCode,
    })),
    dataThrough: {
      traffic: traffic.lastDate,
      queries: queries.lastPeriod,
      pages: pages.lastPeriod,
      crawl: crawl?.date ?? null,
      links,
    },
  };
}
