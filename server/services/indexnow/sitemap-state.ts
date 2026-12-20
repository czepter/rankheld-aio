import * as keyRepo from "#server/repositories/indexnow-key.repo";
import * as urlStateRepo from "#server/repositories/indexnow-url-state.repo";
import * as sitemapEventRepo from "#server/repositories/sitemap-event.repo";
import type { SystemContext } from "#server/services/context";
import { findProjectByIdAsSystem } from "#server/services/projects/access";
import { queues } from "#server/workers/queues";
import {
  normalizeIndexNowUrl,
  parseSitemapLastmod,
} from "~~/shared/utils/indexnow";

import { dropBuildStampedLastmods } from "./build-stamp";
import { projectHosts } from "./hosts";

export type SitemapEntry = {
  url: string;
  lastmod: string | null;
  /** Which sitemap listed it; build stamps are judged per sitemap. */
  sitemap?: string;
};

/** The URLs the latest crawls found in the project's sitemaps. */
export async function listLiveSitemapUrls(
  projectId: number,
): Promise<string[]> {
  const fetches = await sitemapEventRepo.findFetchEventsByProjectId(projectId);
  const sitemapIds = [
    ...new Set(
      fetches
        .filter((event) => event.fetchStatus === "ok")
        .map((event) => event.sitemapId),
    ),
  ];
  const rows =
    await sitemapEventRepo.findMembershipEventsByProjectAndSitemapIds(
      projectId,
      sitemapIds,
    );
  return [...sitemapEventRepo.reduceLiveMembership(rows).values()].map(
    (entry) => entry.pageUrl,
  );
}

/**
 * Called by page discovery after it read a project's sitemaps. A project
 * without a key is left alone. Only URLs of the project's own hosts are kept:
 * a URL on any other host can never be sent. With automatic submit on, the
 * daily job is queued; it works from what was just recorded.
 *
 * `complete` says every sitemap was read; only then are URLs the crawl no
 * longer lists forgotten.
 */
export async function recordSitemapCrawl(
  system: SystemContext,
  projectId: number,
  entries: SitemapEntry[],
  {
    now = new Date(),
    complete = false,
  }: { now?: Date; complete?: boolean } = {},
): Promise<{ recorded: number; queued: boolean }> {
  const row = await keyRepo.findByProjectId(projectId);
  if (!row || entries.length === 0) return { recorded: 0, queued: false };
  const project = await findProjectByIdAsSystem(system, projectId);
  if (!project) return { recorded: 0, queued: false };

  const own = new Set(projectHosts(project.rootUrl));
  const parsed = entries.flatMap((entry) => {
    const normalized = normalizeIndexNowUrl(entry.url);
    if (!normalized.ok || !own.has(normalized.host)) return [];
    return [
      {
        url: normalized.url,
        lastmod: parseSitemapLastmod(entry.lastmod),
        sitemap: entry.sitemap,
      },
    ];
  });
  if (parsed.length === 0) return { recorded: 0, queued: false };

  const byUrl = new Map<string, Date | null>();
  for (const entry of dropBuildStampedLastmods(parsed)) {
    // The latest date wins when a URL is listed twice.
    const previous = byUrl.get(entry.url);
    if (!previous || (entry.lastmod && entry.lastmod > previous)) {
      byUrl.set(entry.url, entry.lastmod ?? previous ?? null);
    }
  }

  await urlStateRepo.upsertSitemapEntries(
    projectId,
    [...byUrl].map(([url, lastmod]) => ({ url, lastmod })),
    now,
    { asBaseline: row.baselinePending },
  );
  if (complete) await urlStateRepo.deleteNotSeenSince(projectId, now);

  // Switched on before there was anything to compare with: this crawl is the
  // starting point, nothing is announced from it.
  if (row.baselinePending) {
    await keyRepo.clearBaselinePending(projectId);
    return { recorded: byUrl.size, queued: false };
  }
  if (!row.autoSubmit) return { recorded: byUrl.size, queued: false };

  // Several crawls of one project in an hour (one per Search Console
  // property) share a job; a second run would find nothing left to send.
  const hour = now.toISOString().slice(0, 13);
  await queues.indexnowAutoSubmit.add(
    `indexnow-auto-submit-${projectId}-${hour}`,
    { projectId },
    { jobId: `indexnow-auto-submit-${projectId}-${hour}` },
  );
  return { recorded: byUrl.size, queued: true };
}
