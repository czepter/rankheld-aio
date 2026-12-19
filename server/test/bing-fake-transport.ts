import { BingClientError } from "#server/services/bing/errors";
import type {
  BingCrawlIssueRaw,
  BingCrawlStatRaw,
  BingLinkCountsPage,
  BingPageStatRaw,
  BingQueryStatRaw,
  BingQuotaRaw,
  BingSiteRaw,
  BingTrafficRaw,
  BingTransport,
  BingTransportMethod,
  BingUrlLinksPage,
} from "#server/services/bing/types";

/**
 * A `BingTransport` that answers from memory, for service and job tests. The
 * data is in the transport's own (raw) shape. `calls` records every call;
 * `failures` makes a method throw once per entry, in order.
 */

export type FakeBingData = {
  sites?: BingSiteRaw[];
  traffic?: BingTrafficRaw[];
  queries?: BingQueryStatRaw[];
  pages?: BingPageStatRaw[];
  crawl?: BingCrawlStatRaw[];
  issues?: BingCrawlIssueRaw[];
  /** One entry per `GetLinkCounts` page, index = page. */
  linkCountPages?: BingLinkCountsPage[];
  urlLinkPages?: BingUrlLinksPage[];
  quota?: BingQuotaRaw;
};

export type FakeBingCall = {
  method: BingTransportMethod;
  args: unknown[];
};

export type FakeBingTransport = BingTransport & {
  calls: FakeBingCall[];
  submitted: { siteUrl: string; urls: string[] }[];
  /** Queue an error for the next call of a method. */
  failNext(method: BingTransportMethod, error?: BingClientError): void;
  data: FakeBingData;
};

export function createFakeBingTransport(
  data: FakeBingData = {},
): FakeBingTransport {
  const calls: FakeBingCall[] = [];
  const submitted: { siteUrl: string; urls: string[] }[] = [];
  const failures = new Map<BingTransportMethod, BingClientError[]>();

  function enter(method: BingTransportMethod, args: unknown[]): void {
    calls.push({ method, args });
    const queue = failures.get(method);
    const error = queue?.shift();
    if (error) throw error;
  }

  return {
    calls,
    submitted,
    data,
    failNext(method, error = new BingClientError("TRANSIENT", method)) {
      failures.set(method, [...(failures.get(method) ?? []), error]);
    },
    async getUserSites() {
      enter("getUserSites", []);
      return data.sites ?? [];
    },
    async getRankAndTrafficStats(siteUrl) {
      enter("getRankAndTrafficStats", [siteUrl]);
      return data.traffic ?? [];
    },
    async getQueryStats(siteUrl) {
      enter("getQueryStats", [siteUrl]);
      return data.queries ?? [];
    },
    async getPageStats(siteUrl) {
      enter("getPageStats", [siteUrl]);
      return data.pages ?? [];
    },
    async getCrawlStats(siteUrl) {
      enter("getCrawlStats", [siteUrl]);
      return data.crawl ?? [];
    },
    async getCrawlIssues(siteUrl) {
      enter("getCrawlIssues", [siteUrl]);
      return data.issues ?? [];
    },
    async getLinkCounts(siteUrl, page) {
      enter("getLinkCounts", [siteUrl, page]);
      const pages = data.linkCountPages ?? [];
      return (
        pages[page] ?? {
          links: [],
          totalPages: Math.max(1, pages.length),
        }
      );
    },
    async getUrlLinks(siteUrl, link, page) {
      enter("getUrlLinks", [siteUrl, link, page]);
      const pages = data.urlLinkPages ?? [];
      return (
        pages[page] ?? { details: [], totalPages: Math.max(1, pages.length) }
      );
    },
    async getUrlSubmissionQuota(siteUrl) {
      enter("getUrlSubmissionQuota", [siteUrl]);
      return data.quota ?? { dailyQuota: 100, monthlyQuota: 1000 };
    },
    async submitUrlBatch(siteUrl, urls) {
      enter("submitUrlBatch", [siteUrl, urls]);
      submitted.push({ siteUrl, urls: [...urls] });
    },
  };
}
