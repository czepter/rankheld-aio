import type { SearchPerformanceSource } from "../utils/search-performance-sources";
import type { BingExcludedReason, BingWeeks } from "./bing";

export type SearchPerformanceTrendPoint = {
  date: string;
  clicks: number;
  impressions: number;
  /** Fraction, four decimals. */
  ctr: number;
  position: number;
  keywordsTop1: number;
  keywordsTop3: number;
  keywordsTop10: number;
  pagesTop10: number;
  newKeywords: number;
  newPages: number;
};

/** Fields of a trend point that Bing only has weekly. */
export const WEEKLY_METRIC_FIELDS = [
  "position",
  "keywordsTop1",
  "keywordsTop3",
  "keywordsTop10",
  "pagesTop10",
  "newKeywords",
  "newPages",
] as const;

export type SearchPerformanceTopQuery = {
  id: string;
  query: string;
  firstSeenDate?: string | null;
  lastSeenDate?: string | null;
  clicks: number;
  impressions: number;
  /** Fraction, four decimals. */
  ctr: number;
  position: number | null;
  /** Positive means better. */
  change: number | null;
  recentPosition?: number | null;
  previousPosition?: number | null;
  isSynthetic?: boolean;
};

export type SearchPerformanceTopPage = {
  id: string;
  url: string;
  title?: string | null;
  statusCode?: number | null;
  clicks: number;
  impressions: number;
  /** Fraction, four decimals. */
  ctr: number;
  position: number | null;
  change: number;
};

/** The Bing side of a non-Google request. */
export type SearchPerformanceBingState = {
  connected: boolean;
  reauthRequired: boolean;
  /** Bing has no country split, so a country filter excludes it. */
  bingExcludedReason: BingExcludedReason | null;
  /** Whole Bing weeks inside the period (position, counts, new). */
  weeks: BingWeeks;
};

/**
 * The Search Performance overview. Same fields as the Google overview
 * (`ProjectOverviewData`) so one screen renders every source; the optional
 * fields only appear for `source=bing|all`.
 */
export type SearchPerformanceOverviewData = {
  projectCuid: string;
  startDate: string;
  endDate: string;
  compare: "previous" | "year";
  totalClicks: number;
  queryClicks: number;
  anonymizedQueryClicks: number;
  unattributedPageClicks: number;
  totalImpressions: number;
  avgCtr: number;
  avgPosition: number;
  clicksDeltaPercent: number | null;
  impressionsDeltaPercent: number | null;
  ctrDeltaPoints: number | null;
  positionDelta: number | null;
  keywordsTotal: number;
  keywordsDelta: number;
  pagesTotal: number;
  pagesDelta: number;
  keywordsTop1Total: number;
  keywordsTop1Delta: number;
  keywordsTop3Total: number;
  keywordsTop3Delta: number;
  keywordsTop10Total: number;
  keywordsTop10Delta: number;
  pagesTop10Total: number;
  pagesTop10Delta: number;
  newKeywordsTotal: number;
  newKeywordsDelta: number;
  newPagesTotal: number;
  newPagesDelta: number;
  topQueries: SearchPerformanceTopQuery[];
  topPages: SearchPerformanceTopPage[];
  /**
   * Daily series. For `bing` and `all` only clicks, impressions and ctr are
   * filled per day; the weekly metrics are 0 here and live in `trendWeekly`.
   */
  trend: SearchPerformanceTrendPoint[];

  /** The source that answered; differs from the requested one on fallback. */
  source?: SearchPerformanceSource;
  bing?: SearchPerformanceBingState;
  /** Daily series per source, for stacked clicks and impressions charts. */
  trendBySource?: {
    google: SearchPerformanceTrendPoint[];
    bing: SearchPerformanceTrendPoint[];
  };
  /**
   * One point per whole Bing week (date = week anchor) with every metric,
   * both sources aggregated to those weeks. Chart position and the counts
   * from here, not from `trend`.
   */
  trendWeekly?: SearchPerformanceTrendPoint[];
  /** The `trend` fields that are only meaningful in `trendWeekly`. */
  weeklyMetricFields?: readonly (typeof WEEKLY_METRIC_FIELDS)[number][];
};

/**
 * Extra fields of the combined Search Performance lists
 * (`/api/projects/:cuid/search-performance/*`). The rows and the other fields
 * are those of the Google endpoints; `source=google` answers without `bing`.
 */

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
