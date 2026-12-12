import { loadBrandSpec } from "#server/services/gsc/brand";

/**
 * The two facts of the project context (RANKH-44) that competitor discovery and
 * the keyword gap read. The brand terms are those of the brand rules (RANKH-62).
 * The competitor limit of RANKH-44 has not landed: until it does, it is the
 * default of 100, and replacing that body is the whole integration (like
 * `context-topics.ts` for the seed topics).
 */

/** Competitors a project may track (RANKH-44). */
export const DEFAULT_COMPETITOR_LIMIT = 100;

/**
 * The brand name and its variants: the context terms and the `brand` rules.
 * A `not_brand` rule is an exception, not a name.
 */
export async function getBrandTerms(projectId: number): Promise<string[]> {
  const { spec } = await loadBrandSpec(projectId);
  return [
    ...spec.terms,
    ...spec.rules
      .filter((rule) => rule.effect === "brand")
      .map((rule) => rule.term),
  ];
}

/** How many competitors the project may have on its board. */
export async function getCompetitorLimit(_projectId: number): Promise<number> {
  return DEFAULT_COMPETITOR_LIMIT;
}
