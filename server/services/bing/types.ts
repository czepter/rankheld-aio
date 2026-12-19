/**
 * Shapes the Bing client hands around. "Raw" rows are what the API said, with
 * field names normalised and nothing reinterpreted (dates are still Bing's
 * strings). "Row" types are what the mappers in `parse.ts` produce for the
 * tables: camelCase column names, without the site id and `fetchedAt`.
 */

export type BingSiteRaw = { siteUrl: string; verified: boolean };

export type BingTrafficRaw = {
  date: string;
  clicks: number;
  impressions: number;
};

export type BingQueryStatRaw = {
  query: string;
  date: string;
  clicks: number;
  impressions: number;
  avgClickPosition: number | null;
  avgImpressionPosition: number | null;
};

export type BingPageStatRaw = Omit<BingQueryStatRaw, "query"> & {
  page: string;
};

export type BingCrawlStatRaw = {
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

export type BingCrawlIssueRaw = {
  url: string;
  httpCode: number | null;
  issues: number | null;
  inLinks: number | null;
};

export type BingLinkCountRaw = { url: string; count: number };

export type BingLinkCountsPage = {
  links: BingLinkCountRaw[];
  totalPages: number;
};

export type BingUrlLinkRaw = { url: string; anchorText: string | null };

export type BingUrlLinksPage = {
  details: BingUrlLinkRaw[];
  totalPages: number;
};

export type BingQuotaRaw = {
  dailyQuota: number | null;
  monthlyQuota: number | null;
};

export type BingTokenResponse = {
  accessToken: string;
  /** Absent when Bing did not rotate it. */
  refreshToken: string | null;
  expiresInSeconds: number;
  /** Space separated scopes, when the response had any. */
  scope: string | null;
};

/**
 * The seam between Rankheld and Bing. Every API call goes through a
 * `BingTransport`; tests hand in a fake one and never reach Bing. `siteUrl` is
 * always the verbatim string `GetUserSites` returned.
 */
export interface BingTransport {
  getUserSites(): Promise<BingSiteRaw[]>;
  getRankAndTrafficStats(siteUrl: string): Promise<BingTrafficRaw[]>;
  getQueryStats(siteUrl: string): Promise<BingQueryStatRaw[]>;
  getPageStats(siteUrl: string): Promise<BingPageStatRaw[]>;
  getCrawlStats(siteUrl: string): Promise<BingCrawlStatRaw[]>;
  getCrawlIssues(siteUrl: string): Promise<BingCrawlIssueRaw[]>;
  /** `page` counts from 0. */
  getLinkCounts(siteUrl: string, page: number): Promise<BingLinkCountsPage>;
  getUrlLinks(
    siteUrl: string,
    link: string,
    page: number,
  ): Promise<BingUrlLinksPage>;
  getUrlSubmissionQuota(siteUrl: string): Promise<BingQuotaRaw>;
  submitUrlBatch(siteUrl: string, urls: string[]): Promise<void>;
}

export type BingTransportMethod = keyof BingTransport;

/** What a mapper produced, and how many input rows it dropped. */
export type BingMapResult<T> = { rows: T[]; skipped: number };

export type BingTrafficRow = {
  date: string;
  clicks: number;
  impressions: number;
};

export type BingQueryWeeklyRow = {
  periodDate: string;
  query: string;
  clicks: number;
  impressions: number;
  avgClickPosition: number | null;
  avgImpressionPosition: number | null;
};

export type BingPageWeeklyRow = {
  periodDate: string;
  pageUrl: string;
  clicks: number;
  impressions: number;
  avgClickPosition: number | null;
  avgImpressionPosition: number | null;
};

export type BingCrawlDailyRow = {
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

export type BingCrawlIssueRow = {
  capturedOn: string;
  url: string;
  httpCode: number;
  issuesFlags: number;
  inLinks: number;
};

export type BingLinkCountRow = {
  capturedOn: string;
  pageUrl: string;
  linkCount: number;
};
