import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as projectSitemapRepo from "#server/repositories/project-sitemap.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { findSitemapUrlByCuid } from "#server/services/sitemaps/report";
import { normalizeSitemapUrl } from "#server/utils/sitemap-url";
import { enqueuePageDiscovery } from "#server/utils/page-discovery-queue";
import { projectSitemapCuid } from "~~/shared/utils/project-sitemap-paths";

import type { Actor } from "#server/services/context";

export async function addSitemap(
  actor: Actor,
  projectCuid: string,
  rawUrl: string,
): Promise<{ cuid: string; url: string }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const url = normalizeSitemapUrl(rawUrl, project.rootUrl);
  await projectSitemapRepo.upsertManual(project.id, url);
  return { cuid: projectSitemapCuid(projectCuid, url), url };
}

async function requireSitemapUrl(
  actor: Actor,
  projectCuid: string,
  sitemapCuid: string,
) {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const url = await findSitemapUrlByCuid(project, projectCuid, sitemapCuid);
  if (!url) throw new ServiceError(404, "Sitemap not found");
  return { project, url };
}

export async function setSitemapState(
  actor: Actor,
  projectCuid: string,
  sitemapCuid: string,
  state: projectSitemapRepo.SitemapState,
): Promise<void> {
  const { project, url } = await requireSitemapUrl(
    actor,
    projectCuid,
    sitemapCuid,
  );
  await projectSitemapRepo.setState(project.id, url, state);
}

/**
 * Read one sitemap again now. Page discovery does the reading, so this queues
 * it for the project's Search Console property, limited to this sitemap.
 */
export async function refreshSitemap(
  actor: Actor,
  projectCuid: string,
  sitemapCuid: string,
): Promise<{ queued: true }> {
  const { project, url } = await requireSitemapUrl(
    actor,
    projectCuid,
    sitemapCuid,
  );

  const decision = (await projectSitemapRepo.findByProjectId(project.id)).find(
    (row) => row.url === url,
  );
  if (decision?.state === "ignored") {
    throw new ServiceError(409, "An ignored sitemap is not read");
  }

  const properties = await gscPropertyRepo.findAllByProjectId(project.id);
  if (properties.length === 0) {
    throw new ServiceError(409, "No Google Search Console property connected");
  }

  for (const property of properties) {
    await enqueuePageDiscovery({
      projectGscPropertyId: property.id,
      discoverySources: ["sitemap"],
      sitemapUrls: [url],
      triggeredBy: "sitemap-refresh",
    });
  }
  return { queued: true };
}
