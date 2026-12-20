import * as projectRepo from "#server/repositories/project.repo";
import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/serp/constants";
import { latestSerpItemsByKeyword } from "#server/services/serp/competitors";
import type { OwnProfilesResponse } from "~~/shared/types/own-profiles";
import {
  brandKeys,
  profileStats,
  profileSuggestions,
} from "~~/shared/utils/own-profile-suggestions";
import {
  MAX_OWN_PROFILES,
  normalizeOwnProfileUrl,
  normalizeOwnProfileUrls,
} from "~~/shared/utils/own-profiles";

import type { Actor } from "#server/services/context";

/**
 * A project's own third-party profiles. Organic SERP results on them count as
 * the project's own (see server/services/serp/snapshot.ts).
 */
export async function getOwnProfileUrls(
  actor: Actor,
  projectCuid: string,
): Promise<{ urls: string[] }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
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
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const normalized = normalizeOwnProfileUrls(
    urls,
    projectDomain(project.rootUrl),
  );
  await projectRepo.updateOwnProfileUrlsById(project.id, normalized);
  return { urls: normalized };
}

export type AddOwnProfilesResult =
  | {
      status: "ok";
      urls: string[];
      added: string[];
      alreadySaved: string[];
      /** Inputs that are no usable profile address, as sent. */
      rejected: string[];
    }
  /** The list would grow past `limit`; nothing was saved. */
  | { status: "limit_exceeded"; limit: number; urls: string[] };

/** Appends profiles and leaves the saved ones as they are. */
export async function addOwnProfiles(
  actor: Actor,
  projectCuid: string,
  inputs: string[],
): Promise<AddOwnProfilesResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const ownDomain = projectDomain(project.rootUrl);
  const wanted = normalizeOwnProfileUrls(inputs, ownDomain);
  const rejected = inputs.filter(
    (input) => !normalizeOwnProfileUrl(input, ownDomain),
  );

  let added: string[] = [];
  let alreadySaved: string[] = [];
  let tooMany = false;
  const urls = await projectRepo.changeOwnProfileUrlsById(
    project.id,
    (current) => {
      const saved = new Set(current.map((url) => url.toLowerCase()));
      added = wanted.filter((url) => !saved.has(url.toLowerCase()));
      alreadySaved = wanted.filter((url) => saved.has(url.toLowerCase()));
      tooMany =
        added.length > 0 && current.length + added.length > MAX_OWN_PROFILES;
      return tooMany ? current : [...current, ...added];
    },
  );

  if (tooMany) {
    return { status: "limit_exceeded", limit: MAX_OWN_PROFILES, urls };
  }
  return { status: "ok", urls, added, alreadySaved, rejected };
}

/**
 * Removes profiles, matching any spelling of a saved address. `notFound`
 * lists the inputs that matched nothing.
 */
export async function removeOwnProfiles(
  actor: Actor,
  projectCuid: string,
  inputs: string[],
): Promise<{ urls: string[]; removed: string[]; notFound: string[] }> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.write",
  );
  const keyOf = (input: string) => normalizeOwnProfileUrl(input)?.toLowerCase();
  const targets = new Set(inputs.map(keyOf));

  let removed: string[] = [];
  const urls = await projectRepo.changeOwnProfileUrlsById(
    project.id,
    (current) => {
      removed = current.filter((url) => targets.has(url.toLowerCase()));
      return current.filter((url) => !targets.has(url.toLowerCase()));
    },
  );

  const removedKeys = new Set(removed.map((url) => url.toLowerCase()));
  const notFound = inputs.filter((input) => {
    const key = keyOf(input);
    return !key || !removedKeys.has(key);
  });
  return { urls, removed, notFound };
}
