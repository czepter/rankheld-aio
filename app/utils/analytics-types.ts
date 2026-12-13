/* The shapes the analytics screens read, as the services answer them. */
import type { getAnalyticsConnectionStatus } from "~~/server/services/analytics/connect";
import type {
  getAnalyticsSummary,
  listAnalyticsSyncEvents,
} from "~~/server/services/analytics/read";
import type { AnalyticsProviderId } from "~~/shared/utils/analytics-sources";

export type AnalyticsStatus = Awaited<
  ReturnType<typeof getAnalyticsConnectionStatus>
>;
export type AnalyticsProperty = NonNullable<AnalyticsStatus["property"]>;
export type AnalyticsSummary = Awaited<ReturnType<typeof getAnalyticsSummary>>;
export type AnalyticsEventsPage = Awaited<
  ReturnType<typeof listAnalyticsSyncEvents>
>;

export type ProviderInfo = {
  id: AnalyticsProviderId;
  name: string;
  configured: boolean;
  auth: "oauth" | "token";
  hosting: Array<"cloud" | "own">;
  siteSelection: Partial<Record<"cloud" | "own", "list" | "typed">>;
  needsTimeZone: boolean;
};

export type AnalyticsSite = {
  siteId: string;
  siteName: string;
  accountName?: string | null;
  currency?: string | null;
  timeZone?: string | null;
};

export type UnmatchedPage = {
  rows: Array<{ host: string; landingPath: string; sessions: number }>;
  total: number;
  totalSessions: number;
  unmatchedShare: number;
  page: number;
  pageSize: number;
};
