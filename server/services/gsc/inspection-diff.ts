import type { InspectionDiffField } from "~~/shared/types/inspection";

/**
 * The readings whose change is worth a line in the history, with the key
 * each has on a stored row. `last_crawl_at` is left out on purpose: Google
 * crawling the page again is not a change of its index status.
 */
const DIFFED = [
  ["verdict", "verdict"],
  ["coverage_state", "coverageState"],
  ["indexing_state", "indexingState"],
  ["robots_txt_state", "robotsTxtState"],
  ["page_fetch_state", "pageFetchState"],
  ["google_canonical", "googleCanonical"],
  ["user_canonical", "userCanonical"],
] as const satisfies ReadonlyArray<
  readonly [InspectionDiffField, keyof InspectionReadingFields]
>;

export type InspectionReadingFields = {
  verdict: string | null;
  coverageState: string | null;
  indexingState: string | null;
  robotsTxtState: string | null;
  pageFetchState: string | null;
  googleCanonical: string | null;
  userCanonical: string | null;
};

export const INSPECTION_DIFF_FIELDS: readonly InspectionDiffField[] =
  DIFFED.map(([name]) => name);

/**
 * Which readings differ from the previous successful reading of the same
 * URL. `null` previous (a first inspection) has nothing to differ from.
 */
export function diffInspection(
  previous: InspectionReadingFields | null,
  current: InspectionReadingFields,
): InspectionDiffField[] {
  if (!previous) return [];
  return DIFFED.filter(
    ([, key]) => (previous[key] ?? null) !== (current[key] ?? null),
  ).map(([name]) => name);
}
