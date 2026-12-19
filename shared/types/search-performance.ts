/**
 * Extra fields of the combined Search Performance lists
 * (`/api/projects/:cuid/search-performance/*`). The rows and the other fields
 * are those of the Google endpoints; `source=google` answers without `bing`.
 */

import type { BingExcludedReason, BingWeeks } from "./bing";

export type SearchPerformanceBingMeta = {
  /** The project has a Bing site. */
  connected: boolean;
  /** The Bing access expired; stored data is still served. */
  reauthRequired: boolean;
  /** A filter Bing cannot honour; Bing then adds no rows. */
  excludedReason: BingExcludedReason | null;
  /** Whole Bing weeks inside the period; null when Bing was not read. */
  weeks: BingWeeks | null;
};
