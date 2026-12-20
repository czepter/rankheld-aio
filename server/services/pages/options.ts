import * as pageRepo from "#server/repositories/page.repo";
import { requireProjectAccess } from "#server/services/projects/access";
import { classifyProjectPageLifecycle } from "#server/utils/project-pages";

import type { Actor } from "#server/services/context";

export type PageOption = { id: string; url: string };

/**
 * Service layer for server/api/projects/[cuid]/pages/options.get.ts
 * (sub-project 5, workers-onto-service-layer). An ownership-scoped project
 * lookup followed by that project's pages reduced to `{ id: cuid, url }`,
 * ascending by url — restricted to "existing" pages (see
 * `classifyProjectPageLifecycle`) so target-page pickers never offer a
 * redirect, a 404, or an unconfirmed GSC/SERP-only URL.
 */
export async function listPageOptions(
  actor: Actor,
  projectCuid: string,
): Promise<{ pages: PageOption[] }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const options = await pageRepo.listOptionsByProjectId(project.id);
  const liveSitemapUrls = await pageRepo.findLiveSitemapMembershipUrlSet(
    project.id,
    options.map((page) => page.url),
  );

  const pages = options
    .filter(
      (page) =>
        classifyProjectPageLifecycle(
          page.statusCode,
          liveSitemapUrls.has(page.url),
        ) === "existing",
    )
    .map((page) => ({ id: page.id, url: page.url }));

  return { pages };
}
