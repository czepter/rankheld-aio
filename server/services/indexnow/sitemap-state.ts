import * as keyRepo from "#server/repositories/indexnow-key.repo";
import * as urlStateRepo from "#server/repositories/indexnow-url-state.repo";
import * as sitemapEventRepo from "#server/repositories/sitemap-event.repo";
import type { SystemContext } from "#server/services/context";
import { queues } from "#server/workers/queues";
import {
  normalizeIndexNowUrl,
  parseSitemapLastmod,
} from "~~/shared/utils/indexnow";

export type SitemapEntry = { url: string; lastmod: string | null };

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
 * without a key is left alone. With automatic submit on, the daily job is
 * queued; it works from what was just recorded.
 */
export async function recordSitemapCrawl(
  _system: SystemContext,
  projectId: number,
  entries: SitemapEntry[],
  now: Date = new Date(),
): Promise<{ recorded: number; queued: boolean }> {
  const row = await keyRepo.findByProjectId(projectId);
  if (!row || entries.length === 0) return { recorded: 0, queued: false };

  const byUrl = new Map<string, Date | null>();
  for (const entry of entries) {
    const normalized = normalizeIndexNowUrl(entry.url);
    if (!normalized.ok) continue;
    const lastmod = parseSitemapLastmod(entry.lastmod);
    // The latest date wins when a URL is listed twice.
    const previous = byUrl.get(normalized.url);
    if (!previous || (lastmod && lastmod > previous)) {
      byUrl.set(normalized.url, lastmod ?? previous ?? null);
    }
  }

  await urlStateRepo.upsertSitemapEntries(
    projectId,
    [...byUrl].map(([url, lastmod]) => ({ url, lastmod })),
    now,
  );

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
