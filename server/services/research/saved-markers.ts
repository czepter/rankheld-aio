/**
 * Which result keywords the project has saved (`isSaved`). The saved list is
 * RANKH-50; until `saved_keywords` exists nothing is saved, and this returns
 * the empty set. RANKH-50 replaces the body with one repository query on
 * (project, normalised keyword, location, language).
 */
export async function listSavedKeywordSet(
  _projectId: number,
  _locationCode: number,
  _languageCode: string,
  _normalizedKeywords: string[],
): Promise<Set<string>> {
  return new Set();
}
