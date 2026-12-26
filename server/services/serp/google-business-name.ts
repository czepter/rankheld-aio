import type { Actor } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/projects/domain";
import type { GoogleBusinessNameResponse } from "~~/shared/types/serp-blocks";
import { latestCompareSitesName } from "./compare-sites-name";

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
