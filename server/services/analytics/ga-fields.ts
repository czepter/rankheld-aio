/**
 * Everything that names a Google Analytics scope, endpoint, metric or
 * dimension lives in this file (RANKH-65), so a rename on Google's side is a
 * one-file change and the allow-list below has one place to be checked.
 *
 * UNVERIFIED: the names, quotas and delays in this file are written from the
 * public Analytics Data API v1beta and Admin API v1beta documentation and have
 * not been confirmed against a live property. `docs/google-analytics-setup.md`
 * lists what to check before the first production consent.
 */

/** Read-only Analytics scope. UNVERIFIED classification: see the setup doc. */
export const GA_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
export const GA_EMAIL_SCOPE = "https://www.googleapis.com/auth/userinfo.email";
export const GA_OAUTH_SCOPES = [GA_SCOPE, GA_EMAIL_SCOPE] as const;

export const GA_DATA_API_BASE = "https://analyticsdata.googleapis.com/v1beta";
export const GA_ADMIN_API_BASE = "https://analyticsadmin.googleapis.com/v1beta";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

/** The default channel group the whole feature is limited to. */
export const GA_ORGANIC_CHANNEL = "Organic Search";

/** Largest `limit` the Data API accepts per request (UNVERIFIED). */
export const GA_MAX_ROWS_PER_REQUEST = 250_000;
/** Rows asked per page while syncing. */
export const GA_SYNC_PAGE_SIZE = 100_000;

/**
 * The fewest days an incremental run refetches, as recent days still change.
 * A nightly run fetches one more, see `incrementalWindows`.
 */
export const GA_INCREMENTAL_DAYS = 4;
export const GA_DEFAULT_BACKFILL_MONTHS = 14;
export const GA_MAX_BACKFILL_MONTHS = 14;

export const GA_METRICS = {
  sessions: "sessions",
  activeUsers: "activeUsers",
  engagedSessions: "engagedSessions",
  keyEvents: "keyEvents",
  totalRevenue: "totalRevenue",
  purchaseRevenue: "purchaseRevenue",
  ecommercePurchases: "ecommercePurchases",
  itemsPurchased: "itemsPurchased",
  eventCount: "eventCount",
} as const;

export const GA_DIMENSIONS = {
  date: "date",
  hostName: "hostName",
  landingPage: "landingPage",
  channelGroup: "sessionDefaultChannelGroup",
  sourceMedium: "sessionSourceMedium",
  eventName: "eventName",
  searchTerm: "searchTerm",
  country: "country",
  deviceCategory: "deviceCategory",
  language: "language",
} as const;

export type GaMetricName = (typeof GA_METRICS)[keyof typeof GA_METRICS];
export type GaDimensionName =
  (typeof GA_DIMENSIONS)[keyof typeof GA_DIMENSIONS];

/**
 * The only fields any request may name. No user id, client id, user property
 * or demographic dimension is on it: the archive and the reports hold
 * aggregated numbers, never a person. A test asserts every request built by
 * the sync and the report definitions against these two lists.
 */
export const GA_ALLOWED_DIMENSIONS: ReadonlySet<string> = new Set(
  Object.values(GA_DIMENSIONS),
);
export const GA_ALLOWED_METRICS: ReadonlySet<string> = new Set(
  Object.values(GA_METRICS),
);

/** The metrics of one archive row, in the order the responses return them. */
export const GA_ARCHIVE_METRICS: readonly GaMetricName[] = [
  GA_METRICS.sessions,
  GA_METRICS.activeUsers,
  GA_METRICS.engagedSessions,
  GA_METRICS.keyEvents,
  GA_METRICS.totalRevenue,
];

export type GaStringFilter = {
  fieldName: string;
  matchType: "EXACT" | "IN_LIST";
  value?: string;
  values?: string[];
};

export type GaNumericFilter = {
  fieldName: string;
  operation: "GREATER_THAN";
  value: number;
};

/** The filter shapes the code uses, mapped to the Data API in the transport. */
export type GaFilter =
  | { kind: "string"; filter: GaStringFilter }
  | { kind: "numeric"; filter: GaNumericFilter }
  | { kind: "not"; expression: GaFilter }
  | { kind: "and"; expressions: GaFilter[] };

export type GaRunReportRequest = {
  startDate: string;
  endDate: string;
  dimensions: string[];
  metrics: string[];
  dimensionFilter?: GaFilter;
  metricFilter?: GaFilter;
  orderBy?: { metric?: string; dimension?: string; desc?: boolean }[];
  limit: number;
  offset: number;
  /** Ask for the total row, used where only a sum is needed. */
  totals?: boolean;
};

export const organicChannelFilter: GaFilter = {
  kind: "string",
  filter: {
    fieldName: GA_DIMENSIONS.channelGroup,
    matchType: "EXACT",
    value: GA_ORGANIC_CHANNEL,
  },
};

/** Every field a request names, for the allow-list check. */
export function fieldsOfRequest(request: GaRunReportRequest): {
  dimensions: string[];
  metrics: string[];
} {
  const dimensions = new Set(request.dimensions);
  const metrics = new Set(request.metrics);

  const visit = (filter: GaFilter | undefined, metricContext: boolean) => {
    if (!filter) return;
    if (filter.kind === "string") {
      (metricContext ? metrics : dimensions).add(filter.filter.fieldName);
    } else if (filter.kind === "numeric") {
      metrics.add(filter.filter.fieldName);
    } else if (filter.kind === "not") {
      visit(filter.expression, metricContext);
    } else {
      for (const expression of filter.expressions)
        visit(expression, metricContext);
    }
  };
  visit(request.dimensionFilter, false);
  visit(request.metricFilter, true);

  for (const order of request.orderBy ?? []) {
    if (order.metric) metrics.add(order.metric);
    if (order.dimension) dimensions.add(order.dimension);
  }

  return { dimensions: [...dimensions], metrics: [...metrics] };
}

/** Names outside the allow-list, empty for a request that is fine. */
export function disallowedFields(request: GaRunReportRequest): string[] {
  const { dimensions, metrics } = fieldsOfRequest(request);
  return [
    ...dimensions.filter((name) => !GA_ALLOWED_DIMENSIONS.has(name)),
    ...metrics.filter((name) => !GA_ALLOWED_METRICS.has(name)),
  ];
}

/** `20261201` → `2026-12-01`. */
export function gaDateToIso(value: string): string {
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
}
