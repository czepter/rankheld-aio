/**
 * Search intent vocabulary (RANKH-1 and RANKH-49). Whichever task lands first
 * creates this file; the labels live under the shared `intent.*` namespace of
 * the i18n files.
 */
export const SEARCH_INTENTS = [
  "informational",
  "commercial",
  "transactional",
  "navigational",
  "unknown",
] as const;

export type SearchIntent = (typeof SEARCH_INTENTS)[number];

export function isSearchIntent(value: unknown): value is SearchIntent {
  return (
    typeof value === "string" &&
    (SEARCH_INTENTS as readonly string[]).includes(value)
  );
}

/**
 * What a provider's intent word means here. `null` stays `null` (the provider
 * said nothing: an empty cell); a word we do not know is `unknown`.
 */
export function toSearchIntent(raw: unknown): SearchIntent | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const word = raw.trim().toLowerCase();
  return isSearchIntent(word) ? word : "unknown";
}
