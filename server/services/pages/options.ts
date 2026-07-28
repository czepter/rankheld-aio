import * as pageRepo from "#server/repositories/page.repo";
import { requireOwnedProject } from "#server/services/projects/ownership";

import type { Actor } from "#server/services/context";

/**
 * Service layer for server/api/projects/[cuid]/pages/options.get.ts
 * (sub-project 5, workers-onto-service-layer). Moved verbatim: an
 * ownership-scoped project lookup followed by that project's pages reduced
 * to `{ id: cuid, url }`, ascending by url.
 */
export async function listPageOptions(
  actor: Actor,
  projectCuid: string,
): Promise<{ pages: pageRepo.PageOptionRow[] }> {
  const project = await requireOwnedProject(actor, projectCuid);
  const pages = await pageRepo.listOptionsByProjectId(project.id);
  return { pages };
}
