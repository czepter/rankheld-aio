import * as savedKeywordRepo from "#server/repositories/saved-keyword.repo";

/**
 * Which result keywords the project has saved (`isSaved`): the saved list
 * (RANKH-50) in this market. One query per 1,000 keywords.
 */
export async function listSavedKeywordSet(
  projectId: number,
  locationCode: number,
  languageCode: string,
  normalizedKeywords: string[],
): Promise<Set<string>> {
  return savedKeywordRepo.listSavedInMarket(
    projectId,
    locationCode,
    languageCode,
    normalizedKeywords,
  );
}
