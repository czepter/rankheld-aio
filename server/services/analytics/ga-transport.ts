import { decryptToken } from "#server/utils/google-oauth";
import { getGaOAuthClient } from "#server/utils/ga-oauth";
import { getRateLimiter } from "#server/utils/rate-limiter";

import { AnalyticsClientError } from "./providers/errors";
import {
  GA_ADMIN_API_BASE,
  GA_DATA_API_BASE,
  GOOGLE_REVOKE_URL,
  disallowedFields,
  type GaFilter,
  type GaRunReportRequest,
} from "./ga-fields";

/**
 * The seam between Rankheld and Google Analytics. Every Google call goes
 * through a `GaTransport`; tests hand in a fake one and never reach Google.
 */

export type GaReportRow = { dimensions: string[]; metrics: number[] };

export type GaReportMetadata = {
  sampled: boolean;
  thresholded: boolean;
  otherRow: boolean;
};

export type GaReportResponse = {
  rows: GaReportRow[];
  /** Rows the query matches in total, not just in this page. */
  rowCount: number;
  /** The total row, when asked for. */
  totals: number[] | null;
  metadata: GaReportMetadata;
};

export type GaPropertySummary = {
  propertyId: string;
  propertyName: string;
  accountName: string | null;
  accountId: string | null;
};

export type GaPropertyDetails = GaPropertySummary & {
  currency: string | null;
  timeZone: string | null;
};

export interface GaTransport {
  runReport(
    propertyId: string,
    request: GaRunReportRequest,
  ): Promise<GaReportResponse>;
  getProperty(propertyId: string): Promise<GaPropertyDetails>;
  listProperties(): Promise<GaPropertySummary[]>;
  /** Revokes the grant at Google. */
  revoke(): Promise<void>;
}

export class GaClientError extends AnalyticsClientError {
  constructor(message: string, code: AnalyticsClientError["code"]) {
    super(message, code);
    this.name = "GaClientError";
  }
}

export function isGaReauthorizationRequiredError(error: unknown): boolean {
  return error instanceof GaClientError && error.code === "AUTH_ERROR";
}

type GoogleErrorShape = {
  code?: number | string;
  message?: string;
  response?: {
    status?: number;
    data?: {
      error?: string | { status?: string; message?: string; code?: number };
      error_description?: string;
    };
  };
};

export function classifyGaRequestError(error: unknown): GaClientError {
  if (error instanceof GaClientError) return error;
  const err = error as GoogleErrorShape;
  const status = err.response?.status ?? Number(err.code);
  const data = err.response?.data;
  const googleError = typeof data?.error === "string" ? data.error : undefined;
  const detail = typeof data?.error === "object" ? data.error : undefined;
  const message =
    detail?.message || err.message || googleError || "Unknown error";

  if (googleError === "invalid_grant" || message === "invalid_grant") {
    return new GaClientError(
      "Google authorization expired or was revoked. Reconnect Google Analytics.",
      "AUTH_ERROR",
    );
  }
  if (status === 401) {
    return new GaClientError(
      "Unauthorized: token may have expired",
      "AUTH_ERROR",
    );
  }
  if (status === 429 || detail?.status === "RESOURCE_EXHAUSTED") {
    return new GaClientError("Analytics quota exhausted", "QUOTA_ERROR");
  }
  if (status === 403) {
    return new GaClientError(
      "Forbidden: property not accessible or the Analytics API is not enabled",
      "PERMISSION_ERROR",
    );
  }
  if (status === 404) {
    return new GaClientError("Property not found", "PROPERTY_NOT_FOUND");
  }
  return new GaClientError(message, "QUERY_ERROR");
}

function toApiFilter(filter: GaFilter): Record<string, unknown> {
  switch (filter.kind) {
    case "string": {
      const { fieldName, matchType, value, values } = filter.filter;
      return {
        filter: {
          fieldName,
          ...(matchType === "IN_LIST"
            ? { inListFilter: { values: values ?? [] } }
            : { stringFilter: { matchType, value: value ?? "" } }),
        },
      };
    }
    case "numeric":
      return {
        filter: {
          fieldName: filter.filter.fieldName,
          numericFilter: {
            operation: filter.filter.operation,
            value: { doubleValue: filter.filter.value },
          },
        },
      };
    case "not":
      return { notExpression: toApiFilter(filter.expression) };
    case "and":
      return {
        andGroup: { expressions: filter.expressions.map(toApiFilter) },
      };
  }
}

export function buildRunReportBody(request: GaRunReportRequest) {
  return {
    dateRanges: [{ startDate: request.startDate, endDate: request.endDate }],
    dimensions: request.dimensions.map((name) => ({ name })),
    metrics: request.metrics.map((name) => ({ name })),
    dimensionFilter: request.dimensionFilter
      ? toApiFilter(request.dimensionFilter)
      : undefined,
    metricFilter: request.metricFilter
      ? toApiFilter(request.metricFilter)
      : undefined,
    orderBys: request.orderBy?.map((order) => ({
      desc: order.desc === true,
      ...(order.metric
        ? { metric: { metricName: order.metric } }
        : { dimension: { dimensionName: order.dimension } }),
    })),
    limit: String(request.limit),
    offset: String(request.offset),
    metricAggregations: request.totals ? ["TOTAL"] : undefined,
    keepEmptyRows: false,
  };
}

type ApiReportResponse = {
  rows?: {
    dimensionValues?: { value?: string }[];
    metricValues?: { value?: string }[];
  }[];
  totals?: { metricValues?: { value?: string }[] }[];
  rowCount?: number;
  metadata?: {
    dataLossFromOtherRow?: boolean;
    samplingMetadatas?: unknown[];
    subjectToThresholding?: boolean;
  };
};

export function parseRunReportResponse(
  response: ApiReportResponse,
): GaReportResponse {
  const rows = (response.rows ?? []).map((row) => ({
    dimensions: (row.dimensionValues ?? []).map((v) => v.value ?? ""),
    metrics: (row.metricValues ?? []).map((v) => Number(v.value ?? 0)),
  }));
  const total = response.totals?.[0]?.metricValues;

  return {
    rows,
    rowCount: response.rowCount ?? rows.length,
    totals: total ? total.map((v) => Number(v.value ?? 0)) : null,
    metadata: {
      sampled: (response.metadata?.samplingMetadatas?.length ?? 0) > 0,
      thresholded: response.metadata?.subjectToThresholding === true,
      otherRow: response.metadata?.dataLossFromOtherRow === true,
    },
  };
}

/** The real transport: one OAuth client with the connection's tokens. */
export async function createGoogleGaTransport(tokens: {
  accessToken: string;
  refreshToken: string;
}): Promise<GaTransport> {
  const client = await getGaOAuthClient();
  client.setCredentials({
    access_token: tokens.accessToken,
    refresh_token: tokens.refreshToken,
  });

  const call = async <T>(options: Parameters<typeof client.request>[0]) => {
    try {
      return (await client.request<T>(options)).data;
    } catch (error) {
      throw classifyGaRequestError(error);
    }
  };

  return {
    async runReport(propertyId, request) {
      const forbidden = disallowedFields(request);
      if (forbidden.length > 0) {
        // Never reached by the code's own definitions; a guard for the next one.
        throw new GaClientError(
          `Field not allowed: ${forbidden.join(", ")}`,
          "QUERY_ERROR",
        );
      }
      const data = await call<ApiReportResponse>({
        method: "POST",
        url: `${GA_DATA_API_BASE}/properties/${encodeURIComponent(propertyId)}:runReport`,
        data: buildRunReportBody(request),
      });
      return parseRunReportResponse(data);
    },

    async getProperty(propertyId) {
      const data = await call<{
        displayName?: string;
        currencyCode?: string;
        timeZone?: string;
        parent?: string;
      }>({
        url: `${GA_ADMIN_API_BASE}/properties/${encodeURIComponent(propertyId)}`,
      });
      const accountId = data.parent?.replace(/^accounts\//, "") ?? null;
      let accountName: string | null = null;
      if (accountId) {
        try {
          const account = await call<{ displayName?: string }>({
            url: `${GA_ADMIN_API_BASE}/accounts/${encodeURIComponent(accountId)}`,
          });
          accountName = account.displayName ?? null;
        } catch {
          // The account name is a label; the property is what matters.
        }
      }
      return {
        propertyId,
        propertyName: data.displayName ?? `Property ${propertyId}`,
        accountName,
        accountId,
        currency: data.currencyCode ?? null,
        timeZone: data.timeZone ?? null,
      };
    },

    async listProperties() {
      const found: GaPropertySummary[] = [];
      let pageToken: string | undefined;
      do {
        const data = await call<{
          accountSummaries?: {
            account?: string;
            displayName?: string;
            propertySummaries?: { property?: string; displayName?: string }[];
          }[];
          nextPageToken?: string;
        }>({
          url: `${GA_ADMIN_API_BASE}/accountSummaries`,
          params: { pageSize: 200, ...(pageToken ? { pageToken } : {}) },
        });
        for (const account of data.accountSummaries ?? []) {
          for (const property of account.propertySummaries ?? []) {
            const id = property.property?.replace(/^properties\//, "");
            if (!id) continue;
            found.push({
              propertyId: id,
              propertyName: property.displayName ?? `Property ${id}`,
              accountName: account.displayName ?? null,
              accountId: account.account?.replace(/^accounts\//, "") ?? null,
            });
          }
        }
        pageToken = data.nextPageToken || undefined;
      } while (pageToken);
      return found;
    },

    async revoke() {
      const token = tokens.refreshToken || tokens.accessToken;
      await client.request({
        method: "POST",
        url: GOOGLE_REVOKE_URL,
        params: { token },
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      });
    },
  };
}

export type GaTokenSource = {
  accessTokenEncrypted: string;
  refreshTokenEncrypted: string;
};

export type GaTransportFactory = (
  connection: GaTokenSource,
) => Promise<GaTransport>;

const defaultTransportFactory: GaTransportFactory = async (connection) =>
  createGoogleGaTransport({
    accessToken: await decryptToken(connection.accessTokenEncrypted),
    refreshToken: await decryptToken(connection.refreshTokenEncrypted),
  });

let transportFactory: GaTransportFactory = defaultTransportFactory;

export function getGaTransport(connection: GaTokenSource) {
  return transportFactory(connection);
}

/** Tests replace the transport; pass nothing to restore the real one. */
export function __setGaTransportFactoryForTests(
  factory?: GaTransportFactory,
): void {
  transportFactory = factory ?? defaultTransportFactory;
}

export type GaRateLimiter = (
  key: string,
) => Promise<{ allowed: boolean; resetAt: number }>;

/** Requests per hour and property the sync and the reports share. */
const GA_REQUESTS_PER_HOUR = 200;

/** One budget per property, shared by the sync and the live reports. */
export function gaRateLimit(propertyId: string) {
  return {
    key: `ga:${propertyId}`,
    limit: GA_REQUESTS_PER_HOUR,
    windowSeconds: 3600,
  };
}

export const redisGaRateLimiter: GaRateLimiter = async (key) => {
  const limiter = await getRateLimiter();
  return limiter.checkRateLimit(key, 1, GA_REQUESTS_PER_HOUR, 3600);
};

/**
 * A transport that asks the shared `RateLimiter` before every report, under
 * the key `ga:<propertyId>`, so the sync and the live reports of one property
 * draw from one budget.
 */
export function withGaRateLimit(
  transport: GaTransport,
  limiter: GaRateLimiter = redisGaRateLimiter,
): GaTransport {
  return {
    ...transport,
    async runReport(propertyId, request) {
      let result: { allowed: boolean; resetAt: number };
      try {
        result = await limiter(gaRateLimit(propertyId).key);
      } catch {
        throw new GaClientError(
          "Rate limit check failed: could not verify quota",
          "RATE_LIMIT",
        );
      }
      if (!result.allowed) {
        const waitSeconds = Math.max(
          0,
          result.resetAt - Math.floor(Date.now() / 1000),
        );
        throw new GaClientError(
          `Rate limit exceeded, reset in ${waitSeconds}s`,
          "RATE_LIMIT",
        );
      }
      return transport.runReport(propertyId, request);
    },
  };
}
