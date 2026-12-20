import * as projectRepo from "#server/repositories/project.repo";
import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/serp/constants";
import { latestCompareSitesName } from "#server/services/serp/compare-sites-name";
import type { Actor } from "#server/services/context";
import type { GoogleBusinessNameResponse } from "~~/shared/types/serp-blocks";

/* The suggestion reads the recent SERPs, so only the settings page asks. */
export async function getGoogleBusinessName(
  actor: Actor,
  projectCuid: string,
  { withSuggestion = false } = {},
): Promise<GoogleBusinessNameResponse> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  return {
    name: project.googleBusinessName,
    suggestion:
      project.googleBusinessName || !withSuggestion
        ? null
        : await latestCompareSitesName(
            project.id,
            projectDomain(project.rootUrl),
          ),
  };
}

export async function setGoogleBusinessName(
  actor: Actor,
  projectCuid: string,
  name: string,
): Promise<{ name: string | null }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const stored = name.trim() || null;
  await projectRepo.updateGoogleBusinessNameById(project.id, stored);
  return { name: stored };
}
