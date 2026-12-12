import type {
  AnalyticsSyncNotes,
  AnalyticsTotals,
} from "~~/shared/utils/analytics-metrics";

/**
 * What an analytics source has to offer. The sync, the connect flow and the
 * readers know only this; everything specific to one source lives in its
 * adapter in this folder.
 */

/** Calendar days in the site's time zone, both included. */
export type AnalyticsSyncWindow = { from: string; to: string };

/** One site (a property, a website) a source holds numbers for. */
export type AnalyticsSite = {
  siteId: string;
  siteName: string;
  accountName: string | null;
  accountId: string | null;
  currency: string | null;
  timeZone: string | null;
};

export type AnalyticsSiteRef = { siteId: string; timeZone: string | null };

/** Organic search numbers of one archive row. */
export type AnalyticsCounts = AnalyticsTotals;

export type AnalyticsDailyRow = AnalyticsCounts & { date: string };

export type AnalyticsLandingRow = AnalyticsCounts & {
  date: string;
  host: string;
  /** As the source reports it; the sync strips query string and fragment. */
  landingPath: string;
};

export type AnalyticsFetch<Row> = { rows: Row[]; notes: AnalyticsSyncNotes };

/** The request budget of a source, for the shared rate limiter. */
export type AnalyticsRateLimit = {
  key: string;
  limit: number;
  windowSeconds: number;
};

export interface AnalyticsProvider {
  listSites(): Promise<AnalyticsSite[]>;
  getSite(siteId: string): Promise<AnalyticsSite>;
  /** One row per day with organic search visits. */
  fetchDaily(
    site: AnalyticsSiteRef,
    window: AnalyticsSyncWindow,
    options?: {
      /**
       * An empty organic answer is to be told apart from a source that cannot
       * work out the segment; the note `segmentEmpty` says so.
       */
      probeEmptySegment?: boolean;
    },
  ): Promise<AnalyticsFetch<AnalyticsDailyRow>>;
  /** One row per day and landing page. */
  fetchLandingPages(
    site: AnalyticsSiteRef,
    window: AnalyticsSyncWindow,
  ): Promise<AnalyticsFetch<AnalyticsLandingRow>>;
  rateLimit(siteId: string): AnalyticsRateLimit;
  /** Takes the grant back at the source, where the source can do that. */
  revoke?(): Promise<void>;
}
