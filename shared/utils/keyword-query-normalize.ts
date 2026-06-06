/**
 * Canonical normalization for GSC search queries.
 *
 * Shared between the server (keyword-query dedup, aggregation) and the client
 * (inline group-by, live match preview) so a query groups identically on both
 * sides. The body MUST stay byte-identical to what `keywordQueries.normalizedQuery`
 * was written with — see `refreshProjectKeywordQueriesFromGsc`.
 */
export function normalizeProjectKeywordQuery(query: string) {
  return query.trim().replace(/\s+/g, " ").toLocaleLowerCase("und");
}
