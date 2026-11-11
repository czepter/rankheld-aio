export type StrikingDistanceWindow = {
  startDate: string;
  endDate: string;
};

export type StrikingDistanceRow = {
  /**
   * keyword_queries cuid for the link to the keyword detail page. `null` for
   * a query the project has no keyword_queries row for: such a row renders
   * unlinked.
   */
  id: string | null;
  query: string;
  impressions: number;
  clicks: number;
  /** Percent (0 to 100), two decimals: total clicks over total impressions. */
  ctr: number;
  /** Impression-weighted average position of the window, two decimals. */
  position: number;
  /**
   * The page with the most impressions for this query, across all countries
   * (the query-and-page table has no country dimension).
   */
  bestPage: { url: string; impressions: number } | null;
  /** previous position minus current position: positive is better. `null` without a previous value. */
  change: number | null;
};

export type StrikingDistanceResponse = {
  rows: StrikingDistanceRow[];
  /** Queries inside the band before the row limit. */
  totalMatches: number;
  hasProperty: boolean;
  /** The window actually evaluated. `null` when the project has no data in the requested range. */
  window: StrikingDistanceWindow | null;
  comparisonWindow: StrikingDistanceWindow | null;
  /** The requested range was longer than the maximum and was cut short. */
  windowClamped: boolean;
  /** Newest day with Search Console data inside the requested range. */
  dataThrough: string | null;
  /** ISO timestamp of the last property sync. */
  lastSyncAt: string | null;
};
