/**
 * The brand terms of a project: what its brand is called and the spellings it
 * is searched under.
 *
 * RANKH-44 (project context) defines this as the project's brand name plus its
 * `brand_variants`, read from `project_contexts`. That table does not exist
 * yet, so this returns no terms and only explicit `brand` rules count. Guessing
 * from the project name or the domain would turn the project's main keyword
 * into "brand" for exact-match domains. Without terms and without a `brand`
 * rule the split shows the "brand name missing" state.
 *
 * When RANKH-44 lands, the body is replaced by the context read and the
 * signature stays; every caller (the brand rule service of RANKH-62) stays as
 * it is.
 *
 * No access check: the caller already holds a project id it resolved through
 * `requireProjectAccess` or `asSystem`.
 */
export async function getBrandTerms(_projectId: number): Promise<string[]> {
  return [];
}
