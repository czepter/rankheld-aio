export const UNASSIGNED_KEYWORD_QUERY = "Nicht zugeordnet";
export const UNASSIGNED_KEYWORD_NORMALIZED_QUERY =
  "__rankheld_unassigned_query__";
export const UNASSIGNED_KEYWORD_COUNTRY_ALL = "all";

export function isUnassignedKeywordNormalizedQuery(value: string | null) {
  return value === UNASSIGNED_KEYWORD_NORMALIZED_QUERY;
}

export function isUnassignedKeywordQuery(value: string | null) {
  return value === UNASSIGNED_KEYWORD_QUERY;
}
