import * as sitemapEventRepo from "#server/repositories/sitemap-event.repo";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { buildDetectedSitemapRows } from "#server/utils/sitemap-display-rows";
import {
  detectSitemapUrls,
  inspectSitemapUrl,
} from "#server/utils/sitemap-detection";
import { projectSitemapCuid } from "~~/shared/utils/project-sitemap-paths";

import type { Actor } from "#server/services/context";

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
  lastRead: string;
  discovered: number;
  indexed: number;
  status: SitemapStatus;
  source: string;
};

export async function getSitemapsReport(
  actor: Actor,
  projectCuid: string,
): Promise<{ sitemaps: SitemapRow[] }> {
  const project = await requireOwnedProject(actor, projectCuid);

  const fetchRows = await sitemapEventRepo.findFetchEventsByProjectId(
    project.id,
  );

  if (fetchRows.length === 0) {
    const detectedSitemaps = await detectSitemapUrls(project.rootUrl);
    const inspectedAt = new Date();
    const inspectedSitemaps = await Promise.all(
      detectedSitemaps.map(async (sitemap) => ({
        ...sitemap,
        inspection: await inspectSitemapUrl(sitemap.url),
      })),
    );

    return {
      sitemaps: buildDetectedSitemapRows(
        inspectedSitemaps,
        inspectedAt,
        (url) => projectSitemapCuid(projectCuid, url),
      ),
    };
  }

  const latestBySitemap = new Map<string, (typeof fetchRows)[number]>();
  for (const row of fetchRows) {
    if (!latestBySitemap.has(row.sitemapId)) {
      latestBySitemap.set(row.sitemapId, row);
    }
  }

  const sitemapIds = Array.from(latestBySitemap.keys());

  const membershipRows =
    await sitemapEventRepo.findMembershipEventsByProjectAndSitemapIds(
      project.id,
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

  const sitemaps = sitemapIds
    .map((sitemapId) => {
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
        source: "Eingetragen",
      };
    })
    .sort((a, b) => a.url.localeCompare(b.url));

  return { sitemaps };
}
