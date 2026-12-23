import * as gscSitemapEventRepo from "#server/repositories/gsc-sitemap-event.repo";
import * as projectSitemapRepo from "#server/repositories/project-sitemap.repo";
import * as sitemapEventRepo from "#server/repositories/sitemap-event.repo";
import { requireProjectAccess } from "#server/services/projects/access";
import { applyDecisions, urlPath } from "#server/utils/sitemap-decisions";
import { buildDetectedSitemapRows } from "#server/utils/sitemap-display-rows";
import {
  detectSitemapUrls,
  inspectSitemapUrl,
} from "#server/utils/sitemap-detection";
import { projectSitemapCuid } from "~~/shared/utils/project-sitemap-paths";

import type { Actor } from "#server/services/context";
import type {
  SitemapListState,
  SitemapSearchConsole,
  SitemapSource,
} from "~~/shared/types/sitemap";

import { applySearchConsole } from "./search-console";

/**
 * Service layer for server/api/projects/[cuid]/sitemaps.get.ts (sub-project
 * 5, workers-onto-service-layer). Moved verbatim, including the "no fetch
 * events yet" live-detection fallback and the indexed/discovered/status
 * derivation.
 */

export type SitemapStatus = "ok" | "warn" | "error";

export type SitemapRow = {
  url: string;
  cuid: string;
  isIndex: boolean;
  submitted: string;
  /** Absent for a sitemap that was added but has not been read yet. */
  lastRead?: string;
  discovered: number;
  indexed: number;
  status: SitemapStatus;
  /** Where the sitemap was found, one entry per place. */
  sources: SitemapSource[];
  /** `ignored` stays in the list but is not read and does not count. */
  state: SitemapListState;
  /** Absent when Search Console has not listed this property's sitemaps. */
  searchConsole?: SitemapSearchConsole;
};

/** A listing older than this says nothing about the sitemaps now. */
const SEARCH_CONSOLE_LOOKBACK_DAYS = 14;

export async function getSitemapsReport(
  actor: Actor,
  projectCuid: string,
): Promise<{ sitemaps: SitemapRow[] }> {
  return buildReport(actor, projectCuid, readSitemaps);
}

/**
 * The same report from stored events and decisions only: without fetch events
 * it does not go and look at the site. For callers that must not cause a fetch.
 */
export async function getStoredSitemapsReport(
  actor: Actor,
  projectCuid: string,
): Promise<{ sitemaps: SitemapRow[] }> {
  return buildReport(actor, projectCuid, readStoredSitemaps);
}

type ReadSitemaps = (
  project: { id: number; rootUrl: string },
  projectCuid: string,
) => Promise<SitemapRow[]>;

async function buildReport(
  actor: Actor,
  projectCuid: string,
  readRows: ReadSitemaps,
): Promise<{ sitemaps: SitemapRow[] }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const decisions = await projectSitemapRepo.findByProjectId(project.id);

  const [read, listed] = await Promise.all([
    readRows(project, projectCuid),
    gscSitemapEventRepo.listLatestListing(
      project.id,
      new Date(Date.now() - SEARCH_CONSOLE_LOOKBACK_DAYS * 86_400_000),
    ),
  ]);
  return {
    sitemaps: applyDecisions(
      applySearchConsole(read, listed, projectCuid),
      decisions,
      projectCuid,
    ),
  };
}

/** The sitemaps as the crawler last saw them, before the user's decisions. */
async function readSitemaps(
  project: { id: number; rootUrl: string },
  projectCuid: string,
): Promise<SitemapRow[]> {
  const fetchRows = await sitemapEventRepo.findFetchEventsByProjectId(
    project.id,
  );

  if (fetchRows.length > 0) {
    return storedRows(project.id, projectCuid, fetchRows);
  }

  const detectedSitemaps = await detectSitemapUrls(project.rootUrl);
  const inspectedAt = new Date();
  const inspectedSitemaps = await Promise.all(
    detectedSitemaps.map(async (sitemap) => ({
      ...sitemap,
      inspection: await inspectSitemapUrl(sitemap.url),
    })),
  );

  return buildDetectedSitemapRows(inspectedSitemaps, inspectedAt, (url) =>
    projectSitemapCuid(projectCuid, url),
  );
}

async function readStoredSitemaps(
  project: { id: number },
  projectCuid: string,
): Promise<SitemapRow[]> {
  const fetchRows = await sitemapEventRepo.findFetchEventsByProjectId(
    project.id,
  );
  return fetchRows.length > 0
    ? storedRows(project.id, projectCuid, fetchRows)
    : [];
}

async function storedRows(
  projectId: number,
  projectCuid: string,
  fetchRows: Awaited<
    ReturnType<typeof sitemapEventRepo.findFetchEventsByProjectId>
  >,
): Promise<SitemapRow[]> {
  const latestBySitemap = new Map<string, (typeof fetchRows)[number]>();
  for (const row of fetchRows) {
    if (!latestBySitemap.has(row.sitemapId)) {
      latestBySitemap.set(row.sitemapId, row);
    }
  }

  const sitemapIds = Array.from(latestBySitemap.keys());

  const membershipRows =
    await sitemapEventRepo.findMembershipEventsByProjectAndSitemapIds(
      projectId,
      sitemapIds,
    );

  const latestMembershipByKey = new Map<string, "add" | "remove">();

  for (const row of membershipRows) {
    const key = `${row.sitemapId}::${row.pageUrl}`;
    if (!latestMembershipByKey.has(key)) {
      latestMembershipByKey.set(
        key,
        row.event === "removed" ? "remove" : "add",
      );
    }
  }

  const indexedBySitemap = new Map<string, number>();
  for (const [key, state] of latestMembershipByKey.entries()) {
    if (state !== "add") continue;
    const sitemapId = key.split("::")[0];
    if (!sitemapId) continue;
    indexedBySitemap.set(sitemapId, (indexedBySitemap.get(sitemapId) ?? 0) + 1);
  }

  return sitemapIds
    .map((sitemapId): SitemapRow => {
      const latest = latestBySitemap.get(sitemapId)!;
      const discovered = latest.urlCount ?? 0;
      const indexed = indexedBySitemap.get(sitemapId) ?? 0;

      let status: SitemapStatus = "ok";
      if (latest.fetchStatus !== "ok") {
        status = "error";
      } else if (indexed < discovered) {
        status = "warn";
      }

      return {
        url: sitemapId,
        cuid: projectSitemapCuid(projectCuid, sitemapId),
        isIndex: false,
        submitted: latest.capturedAt.toISOString().split("T")[0]!,
        lastRead: latest.capturedAt.toISOString().split("T")[0]!,
        discovered,
        indexed,
        status,
        // The crawler only reads two guessed paths, so this is where it
        // looked, not a claim about how the site announces its sitemap.
        sources: [{ kind: "path", ref: urlPath(sitemapId) }],
        state: "active",
      };
    })
    .sort((a, b) => a.url.localeCompare(b.url));
}

/**
 * The URL behind a sitemap `cuid` of this project, or `null`. The cuid is a
 * hash, so it can only be matched against URLs the project already knows: its
 * decisions and the sitemaps the crawler recorded. Only when neither knows it
 * does it fall back to what the report would list now, which reads the site.
 */
export async function findSitemapUrlByCuid(
  project: { id: number; rootUrl: string },
  projectCuid: string,
  sitemapCuid: string,
): Promise<string | null> {
  const [decisions, fetchRows] = await Promise.all([
    projectSitemapRepo.findByProjectId(project.id),
    sitemapEventRepo.findFetchEventsByProjectId(project.id),
  ]);

  const known = new Set([
    ...decisions.map((row) => row.url),
    ...fetchRows.map((row) => row.sitemapId),
  ]);
  for (const url of known) {
    if (projectSitemapCuid(projectCuid, url) === sitemapCuid) return url;
  }

  if (fetchRows.length > 0) return null;
  const read = await readSitemaps(project, projectCuid);
  return read.find((row) => row.cuid === sitemapCuid)?.url ?? null;
}
