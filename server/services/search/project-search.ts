import * as pageRepo from "#server/repositories/page.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  PROJECT_SEARCH_MAX_LENGTH,
  PROJECT_SEARCH_MIN_LENGTH,
  type ProjectSearchResponse,
} from "~~/shared/types/project-search";

export const PROJECT_SEARCH_LIMIT = 5;

/** One string of 2 to 100 characters without control characters, else 400. */
export function parseSearchTerm(raw: unknown): string {
  const term = typeof raw === "string" ? raw.trim() : "";
  if (
    term.length < PROJECT_SEARCH_MIN_LENGTH ||
    term.length > PROJECT_SEARCH_MAX_LENGTH ||
    /\p{Cc}/u.test(term)
  ) {
    throw new ServiceError(400, "Invalid search term");
  }
  return term;
}

/**
 * A "contains" pattern in which the term is literal. The backslash is LIKE's
 * escape character, so it is escaped in the same pass as the wildcards.
 */
export const containsPattern = (term: string) =>
  `%${term.replace(/[\\%_]/g, "\\$&")}%`;

/** Tracked keywords and pages of one project that contain the term. */
export async function searchProject(
  userId: string,
  projectCuid: string,
  rawTerm: unknown,
): Promise<ProjectSearchResponse> {
  /* Ownership first: a foreign project answers 404 whatever the term. */
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const pattern = containsPattern(parseSearchTerm(rawTerm));

  /* One row more than listed says whether there are more. */
  const [keywords, pages] = await Promise.all([
    trackedKeywordRepo.searchByProject(
      project.id,
      pattern,
      PROJECT_SEARCH_LIMIT + 1,
    ),
    pageRepo.searchByProject(project.id, pattern, PROJECT_SEARCH_LIMIT + 1),
  ]);

  return {
    keywords: keywords.slice(0, PROJECT_SEARCH_LIMIT),
    keywordsMore: keywords.length > PROJECT_SEARCH_LIMIT,
    pages: pages.slice(0, PROJECT_SEARCH_LIMIT),
    pagesMore: pages.length > PROJECT_SEARCH_LIMIT,
  };
}
