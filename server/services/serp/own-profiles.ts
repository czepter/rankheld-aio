import type { Actor } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/projects/domain";
import type { OwnProfilesResponse } from "~~/shared/types/own-profiles";
import {
  brandKeys,
  profileStats,
  profileSuggestions,
} from "~~/shared/utils/own-profile-suggestions";
import { latestSerpItemsByKeyword } from "./competitors";

/**
 * The list plus per-profile SERP stats and suggestions from the latest SERPs.
 * Reads every active keyword's latest SERP, so only the settings page and the
 * MCP profile tool ask for it.
 */
export async function getOwnProfilesWithSuggestions(
  actor: Actor,
  projectCuid: string,
): Promise<OwnProfilesResponse> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const urls = project.ownProfileUrls;
  const byKeyword = await latestSerpItemsByKeyword(project.id);
  const entries = [...byKeyword.values()];
  return {
    urls,
    stats: profileStats(urls, entries),
    suggestions: profileSuggestions(entries, {
      keys: brandKeys(project.name, project.rootUrl),
      saved: urls,
      ownDomain: projectDomain(project.rootUrl),
    }),
  };
}
