/**
 * Response types of the Bing read routes under `/api/projects/:cuid/bing/`.
 * Field names and units follow the Search Console responses (`overview`,
 * `queries`, `pages`): CTR of a list row is a percent with two decimals, the
 * overview CTR a fraction with four, positions have two decimals, `change` is
 * previous minus current position (positive means better).
 *
 * Bing figures are never combined with Google figures here. Positions in
 * particular are reported per source.
 */

import type { BingIssueKey } from "../utils/bing-issues";

/** Set when a filter cannot be honoured for Bing; the payload is then empty. */
export type BingExcludedReason = "country_filter" | "brand_filter";

/** Every Bing read answers 200; `connected: false` means there is no site. */
export type BingNotConnected = { connected: false };

export type BingConnectedBase = {
  connected: true;
  /** The connection needs the user to reconnect; stored data is still served. */
  reauthRequired: boolean;
  bingExcludedReason: BingExcludedReason | null;
};

export type BingRead<T> = BingNotConnected | (BingConnectedBase & T);

/** Whole Bing weeks inside the requested period. */
export type BingWeeks = {
  /** First day of the first whole week; null when the period holds none. */
  from: string | null;
  /** Last day of the last whole week; null when the period holds none. */
  to: string | null;
  /** Weeks Bing has for the period that are cut by its edge and left out. */
  droppedPartial: number;
};

export type BingTrendPoint = {
  date: string;
  clicks: number;
  impressions: number;
};

export type BingMetricsRow = {
  clicks: number;
  impressions: number;
  /** Percent, two decimals, as the Google lists. */
  ctr: number;
  /** Impression position, two decimals; null when Bing sent none. */
  position: number | null;
  /** Click position (rows with clicks only); detail, never mixed into `position`. */
  clickPosition: number | null;
  /** Previous minus current position; null when either side has none. */
  change: number | null;
};

export type BingQueryRow = BingMetricsRow & {
  id: string;
  query: string;
  firstSeenDate: string | null;
  lastSeenDate: string | null;
  isNew: boolean;
};

export type BingPageRow = BingMetricsRow & {
  /** Page cuid when the URL belongs to a project page, else the URL. */
  id: string;
  url: string;
  /** Page cuid of the matching project page; null when there is none. */
  pageId: string | null;
  title: string | null;
  firstSeenDate: string | null;
  lastSeenDate: string | null;
  isNew: boolean;
};

export type BingCrawlSummary = {
  date: string;
  crawledPages: number | null;
  crawlErrors: number | null;
  inIndex: number | null;
  inLinks: number | null;
  code2xx: number | null;
  code301: number | null;
  code302: number | null;
  code4xx: number | null;
  code5xx: number | null;
  allOtherCodes: number | null;
  blockedByRobotsTxt: number | null;
  containsMalware: number | null;
};

export type BingOverviewData = {
  projectCuid: string;
  startDate: string;
  endDate: string;
  compare: "previous" | "year";
  granularity: { totals: "day"; lists: "week" };
  weeks: BingWeeks;
  totalClicks: number;
  totalImpressions: number;
  /** Fraction, four decimals. */
  avgCtr: number;
  /** Impression-weighted over whole weeks; null without any. */
  avgPosition: number | null;
  clicksDeltaPercent: number | null;
  impressionsDeltaPercent: number | null;
  ctrDeltaPoints: number | null;
  positionDelta: number | null;
  trend: BingTrendPoint[];
  topQueries: BingQueryRow[];
  topPages: BingPageRow[];
  crawl: BingCrawlSummary | null;
  /** Inbound links over the newest link snapshot; null without one. */
  linkTotal: number | null;
};
export type BingOverviewResponse = BingRead<BingOverviewData>;

export type BingQueriesData = {
  queries: BingQueryRow[];
  total: number;
  limit: number;
  offset: number;
  weeks: BingWeeks;
  granularity: "week";
};
export type BingQueriesResponse = BingRead<BingQueriesData>;

export type BingSeriesPoint = {
  /** Week anchor as Bing sent it. */
  date: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  clickPosition: number | null;
};

export type BingQueryDetailData = {
  query: string;
  series: BingSeriesPoint[];
  weeks: BingWeeks;
  granularity: "week";
};
export type BingQueryDetailResponse = BingRead<BingQueryDetailData>;

export type BingPagesData = {
  pages: BingPageRow[];
  total: number;
  limit: number;
  offset: number;
  weeks: BingWeeks;
  granularity: "week";
};
export type BingPagesResponse = BingRead<BingPagesData>;

export type BingPageDetailData = {
  url: string;
  pageId: string | null;
  series: BingSeriesPoint[];
  weeks: BingWeeks;
  granularity: "week";
};
export type BingPageDetailResponse = BingRead<BingPageDetailData>;

export type BingGroupKind = "query" | "page";

export type BingGroupRow = {
  groupId: string;
  name: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  /** Members with a Bing row in the weeks; the rest count in `totalMembers` only. */
  matchedMembers: number;
  totalMembers: number;
};

export type BingGroupsData = {
  kind: BingGroupKind;
  groups: BingGroupRow[];
  weeks: BingWeeks;
  granularity: "week";
};
export type BingGroupsResponse = BingRead<BingGroupsData>;

export type BingCrawlSeriesPoint = BingCrawlSummary;

export type BingCrawlData = {
  latest: BingCrawlSummary | null;
  series: BingCrawlSeriesPoint[];
  issues: {
    capturedOn: string | null;
    total: number;
    byHttpCode: { httpCode: number | null; count: number }[];
    history: { capturedOn: string; count: number }[];
  };
  links: {
    capturedOn: string | null;
    total: number | null;
    series: { capturedOn: string; total: number; pages: number }[];
  };
};
export type BingCrawlResponse = BingRead<BingCrawlData>;

export type BingCrawlIssueRow = {
  url: string;
  httpCode: number | null;
  /** The raw flag integer. */
  flags: number;
  /** Decoded flags; `unknown` carries only its bit. */
  issues: (
    { bit: number; key: BingIssueKey } | { bit: number; key: "unknown" }
  )[];
  inLinks: number | null;
};

export type BingCrawlIssuesData = {
  capturedOn: string | null;
  issues: BingCrawlIssueRow[];
  total: number;
  limit: number;
  offset: number;
};
export type BingCrawlIssuesResponse = BingRead<BingCrawlIssuesData>;

export type BingLinkCountRow = {
  url: string;
  linkCount: number;
  pageId: string | null;
};

export type BingLinkCountsData = {
  capturedOn: string | null;
  links: BingLinkCountRow[];
  total: number;
  limit: number;
  offset: number;
};
export type BingLinkCountsResponse = BingRead<BingLinkCountsData>;

export type BingUrlLinksData = {
  url: string;
  page: number;
  totalPages: number;
  links: { url: string; anchorText: string | null }[];
};
export type BingUrlLinksResponse = BingRead<BingUrlLinksData>;
