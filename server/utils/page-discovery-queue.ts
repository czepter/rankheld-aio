import { queues } from "#server/workers/queues";

/**
 * Queue one run of page discovery for a GSC property. `sitemapUrls` limits the
 * sitemap step to those sitemaps; without it the step reads the usual ones.
 */
export async function enqueuePageDiscovery(args: {
  projectGscPropertyId: number;
  discoverySources: Array<"gsc" | "sitemap">;
  sitemapUrls?: string[];
  triggeredBy: string;
}) {
  await queues.pageDiscovery.add(
    `page-discovery-${args.triggeredBy}-${args.projectGscPropertyId}`,
    args,
  );
}
