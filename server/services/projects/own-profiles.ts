import * as projectRepo from "#server/repositories/project.repo";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { projectDomain } from "#server/services/serp/constants";
import { latestSerpItemsByKeyword } from "#server/services/serp/competitors";
import type { OwnProfilesResponse } from "~~/shared/types/own-profiles";
import {
  brandKeys,
  profileStats,
  profileSuggestions,
} from "~~/shared/utils/own-profile-suggestions";
import { normalizeOwnProfileUrls } from "~~/shared/utils/own-profiles";

import type { Actor } from "#server/services/context";

/**
 * A project's own third-party profiles. Organic SERP results on them count as
 * the project's own (see server/services/serp/snapshot.ts).
 */
export async function getOwnProfileUrls(
  actor: Actor,
  projectCuid: string,
): Promise<{ urls: string[] }> {
  const project = await requireOwnedProject(actor, projectCuid);
  return { urls: project.ownProfileUrls };
}

/**
 * The list plus per-profile SERP stats and suggestions from the latest SERPs.
 * Reads every active keyword's latest SERP, so only the settings page asks
 * for it.
 */
export async function getOwnProfilesWithSuggestions(
  actor: Actor,
  projectCuid: string,
): Promise<OwnProfilesResponse> {
  const project = await requireOwnedProject(actor, projectCuid);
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

/**
 * Replaces the list. Entries are normalised; unusable ones (no path segment,
 * the project's own domain, not a URL) and duplicates are dropped, and the
 * normalised list is what is stored and returned.
 */
export async function setOwnProfiles(
  actor: Actor,
  projectCuid: string,
  urls: string[],
): Promise<{ urls: string[] }> {
  const project = await requireOwnedProject(actor, projectCuid);
  const normalized = normalizeOwnProfileUrls(
    urls,
    projectDomain(project.rootUrl),
  );
  await projectRepo.updateOwnProfileUrlsById(project.id, normalized);
  return { urls: normalized };
}
