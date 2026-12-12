/**
 * The two facts of the project context (RANKH-44) that competitor discovery and
 * the keyword gap read. RANKH-44 has not landed: until it does, a project has no
 * brand terms and the competitor limit is the default of 100. The call sites
 * stay, so replacing these two bodies is the whole integration (like
 * `context-topics.ts` for the seed topics).
 */

/** Competitors a project may track (RANKH-44). */
export const DEFAULT_COMPETITOR_LIMIT = 100;

/** The brand name and its variants (RANKH-44 `getBrandTerms`). */
export async function getBrandTerms(_projectId: number): Promise<string[]> {
  return [];
}

/** How many competitors the project may have on its board. */
export async function getCompetitorLimit(_projectId: number): Promise<number> {
  return DEFAULT_COMPETITOR_LIMIT;
}
