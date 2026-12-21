import { createHash } from "node:crypto";

import * as gaConnectionRepo from "#server/repositories/ga-connection.repo";
import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import { getRedis } from "#server/infra/redis";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { engagementRate } from "~~/shared/utils/analytics-metrics";

import {
  GA_DIMENSIONS,
  GA_METRICS,
  organicChannelFilter,
  type GaFilter,
  type GaRunReportRequest,
} from "./ga-fields";
import {
  GaClientError,
  getGaTransport,
  withGaRateLimit,
  type GaRateLimiter,
  type GaReportMetadata,
  type GaReportResponse,
  type GaTransport,
} from "./ga-transport";
import { analyticsError } from "./errors";
import { gateOfSource } from "./gate";
import { ARCHIVE_REPORT_KEYS } from "./read";
import { analyticsSource } from "./providers/registry";
import { ANALYTICS_MESSAGES, analyticsMessageData } from "./messages";

export const ANALYTICS_REPORT_KEYS = [
  "page_performance",
  "key_events",
  "acquisition",
  "ecommerce",
  "site_search",
  "audience",
  "measurement_health",
] as const;
export type AnalyticsReportKey = (typeof ANALYTICS_REPORT_KEYS)[number];

export const REPORT_DEFAULT_LIMIT = 100;
export const REPORT_MAX_LIMIT = 1000;
const REPORT_CACHE_SECONDS = 3600;

export type AnalyticsReportParams = {
  startDate: string;
  endDate: string;
  limit: number;
  offset: number;
  organicOnly: boolean;
};

export type AnalyticsReportResult = {
  rows: Record<string, unknown>[];
  total: number;
  cached: boolean;
  fetchedAt: string;
  notes: string[];
};

/** Where answers are kept for an hour. Redis in production. */
export interface ReportCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
}

const redisCache: ReportCache = {
  get: (key) => getRedis().get(key),
  async set(key, value, ttlSeconds) {
    await getRedis().set(key, value, "EX", ttlSeconds);
  },
};

type ReportContext = {
  transport: GaTransport;
  propertyId: string;
  params: AnalyticsReportParams;
};

type DefinitionResult = {
  rows: Record<string, unknown>[];
  total: number;
  metadata: GaReportMetadata[];
};

function and(...filters: Array<GaFilter | undefined>): GaFilter | undefined {
  const present = filters.filter((f): f is GaFilter => f !== undefined);
  if (present.length === 0) return undefined;
  return present.length === 1
    ? present[0]
    : { kind: "and", expressions: present };
}

function organic(params: AnalyticsReportParams) {
  return params.organicOnly ? organicChannelFilter : undefined;
}

function base(
  params: AnalyticsReportParams,
  request: Pick<GaRunReportRequest, "dimensions" | "metrics"> &
    Partial<GaRunReportRequest>,
): GaRunReportRequest {
  return {
    startDate: params.startDate,
    endDate: params.endDate,
    limit: params.limit,
    offset: params.offset,
    ...request,
  };
}

/** Merges the result lists of several breakdowns and pages the combined list. */
function pageMerged(
  breakdowns: Array<{
    rows: Record<string, unknown>[];
    metadata: GaReportMetadata;
  }>,
  params: AnalyticsReportParams,
): DefinitionResult {
  const all = breakdowns.flatMap((b) => b.rows);
  return {
    rows: all.slice(params.offset, params.offset + params.limit),
    total: all.length,
    metadata: breakdowns.map((b) => b.metadata),
  };
}

const MAX_PER_BREAKDOWN = REPORT_MAX_LIMIT;

async function breakdown(
  ctx: ReportContext,
  name: string,
  dimension: string,
  metrics: string[],
  metricKeys: string[],
  filter?: GaFilter,
) {
  const response = await ctx.transport.runReport(
    ctx.propertyId,
    base(ctx.params, {
      dimensions: [dimension],
      metrics,
      dimensionFilter: filter,
      orderBy: [{ metric: metrics[0], desc: true }],
      limit: MAX_PER_BREAKDOWN,
      offset: 0,
    }),
  );
  return {
    metadata: response.metadata,
    rows: response.rows.map((row) => ({
      breakdown: name,
      value: row.dimensions[0] ?? "",
      ...Object.fromEntries(
        metricKeys.map((key, i) => [key, row.metrics[i] ?? 0]),
      ),
    })),
  };
}

const DEFINITIONS: Record<
  AnalyticsReportKey,
  (ctx: ReportContext) => Promise<DefinitionResult>
> = {
  async page_performance({ transport, propertyId, params }) {
    const response = await transport.runReport(
      propertyId,
      base(params, {
        dimensions: [GA_DIMENSIONS.hostName, GA_DIMENSIONS.landingPage],
        metrics: [
          GA_METRICS.sessions,
          GA_METRICS.engagedSessions,
          GA_METRICS.keyEvents,
          GA_METRICS.totalRevenue,
        ],
        dimensionFilter: organic(params),
        orderBy: [{ metric: GA_METRICS.sessions, desc: true }],
      }),
    );
    return {
      total: response.rowCount,
      metadata: [response.metadata],
      rows: response.rows.map((row) => {
        const [sessions = 0, engaged = 0, keyEvents = 0, revenue = 0] =
          row.metrics;
        return {
          host: row.dimensions[0] ?? "",
          landingPage: row.dimensions[1] ?? "",
          sessions,
          engagementRate: engagementRate(engaged, sessions),
          keyEvents,
          revenue,
        };
      }),
    };
  },

  async key_events({ transport, propertyId, params }) {
    const withKeyEvents: GaFilter = {
      kind: "numeric",
      filter: {
        fieldName: GA_METRICS.keyEvents,
        operation: "GREATER_THAN",
        value: 0,
      },
    };
    const events = await transport.runReport(
      propertyId,
      base(params, {
        dimensions: [GA_DIMENSIONS.eventName],
        metrics: [GA_METRICS.keyEvents],
        dimensionFilter: organic(params),
        metricFilter: withKeyEvents,
        orderBy: [{ metric: GA_METRICS.keyEvents, desc: true }],
      }),
    );
    const names = events.rows.map((row) => row.dimensions[0] ?? "");
    const metadata = [events.metadata];
    const top = new Map<
      string,
      Array<{ landingPage: string; keyEvents: number }>
    >();

    if (names.length > 0) {
      const pages = await transport.runReport(
        propertyId,
        base(params, {
          dimensions: [GA_DIMENSIONS.eventName, GA_DIMENSIONS.landingPage],
          metrics: [GA_METRICS.keyEvents],
          dimensionFilter: and(organic(params), {
            kind: "string",
            filter: {
              fieldName: GA_DIMENSIONS.eventName,
              matchType: "IN_LIST",
              values: names,
            },
          }),
          metricFilter: withKeyEvents,
          orderBy: [{ metric: GA_METRICS.keyEvents, desc: true }],
          limit: 10_000,
          offset: 0,
        }),
      );
      metadata.push(pages.metadata);
      for (const row of pages.rows) {
        const name = row.dimensions[0] ?? "";
        const list = top.get(name) ?? [];
        if (list.length < 5) {
          list.push({
            landingPage: row.dimensions[1] ?? "",
            keyEvents: row.metrics[0] ?? 0,
          });
        }
        top.set(name, list);
      }
    }

    return {
      total: events.rowCount,
      metadata,
      rows: events.rows.map((row) => ({
        eventName: row.dimensions[0] ?? "",
        keyEvents: row.metrics[0] ?? 0,
        topLandingPages: top.get(row.dimensions[0] ?? "") ?? [],
      })),
    };
  },

  // The channel is the question here: `organicOnly` does not apply.
  async acquisition(ctx) {
    const metrics = [
      GA_METRICS.sessions,
      GA_METRICS.engagedSessions,
      GA_METRICS.keyEvents,
    ];
    const keys = ["sessions", "engagedSessions", "keyEvents"];
    const [channels, sources] = await Promise.all([
      breakdown(
        ctx,
        "channel_group",
        GA_DIMENSIONS.channelGroup,
        metrics,
        keys,
      ),
      breakdown(
        ctx,
        "source_medium",
        GA_DIMENSIONS.sourceMedium,
        metrics,
        keys,
      ),
    ]);
    return pageMerged([channels, sources], ctx.params);
  },

  async ecommerce({ transport, propertyId, params }) {
    const response = await transport.runReport(
      propertyId,
      base(params, {
        dimensions: [GA_DIMENSIONS.landingPage],
        metrics: [
          GA_METRICS.ecommercePurchases,
          GA_METRICS.purchaseRevenue,
          GA_METRICS.itemsPurchased,
        ],
        dimensionFilter: organic(params),
        orderBy: [{ metric: GA_METRICS.purchaseRevenue, desc: true }],
      }),
    );
    return {
      total: response.rowCount,
      metadata: [response.metadata],
      rows: response.rows.map((row) => ({
        landingPage: row.dimensions[0] ?? "",
        purchases: row.metrics[0] ?? 0,
        revenue: row.metrics[1] ?? 0,
        items: row.metrics[2] ?? 0,
      })),
    };
  },

  async site_search({ transport, propertyId, params }) {
    const response = await transport.runReport(
      propertyId,
      base(params, {
        dimensions: [GA_DIMENSIONS.searchTerm],
        metrics: [GA_METRICS.eventCount],
        dimensionFilter: and(organic(params), {
          kind: "not",
          expression: {
            kind: "string",
            filter: {
              fieldName: GA_DIMENSIONS.searchTerm,
              matchType: "EXACT",
              value: "(not set)",
            },
          },
        }),
        orderBy: [{ metric: GA_METRICS.eventCount, desc: true }],
      }),
    );
    return {
      total: response.rowCount,
      metadata: [response.metadata],
      rows: response.rows.map((row) => ({
        searchTerm: row.dimensions[0] ?? "",
        count: row.metrics[0] ?? 0,
      })),
    };
  },

  // Aggregates only: three separate breakdowns, never a cross of them.
  async audience(ctx) {
    const filter = organic(ctx.params);
    const metrics = [GA_METRICS.sessions, GA_METRICS.activeUsers];
    const keys = ["sessions", "activeUsers"];
    const [countries, devices, languages] = await Promise.all([
      breakdown(ctx, "country", GA_DIMENSIONS.country, metrics, keys, filter),
      breakdown(
        ctx,
        "device_category",
        GA_DIMENSIONS.deviceCategory,
        metrics,
        keys,
        filter,
      ),
      breakdown(ctx, "language", GA_DIMENSIONS.language, metrics, keys, filter),
    ]);
    return pageMerged([countries, devices, languages], ctx.params);
  },

  async measurement_health({ transport, propertyId, params }) {
    const window = { startDate: params.startDate, endDate: params.endDate };
    const daily = await transport.runReport(propertyId, {
      ...window,
      dimensions: [GA_DIMENSIONS.date],
      metrics: [GA_METRICS.sessions],
      orderBy: [{ dimension: GA_DIMENSIONS.date, desc: true }],
      limit: 400,
      offset: 0,
    });
    const withSessions = daily.rows.filter((row) => (row.metrics[0] ?? 0) > 0);
    const lastDay = withSessions[0]?.dimensions[0] ?? null;

    const keyEvents = await transport.runReport(propertyId, {
      ...window,
      dimensions: [GA_DIMENSIONS.eventName],
      metrics: [GA_METRICS.keyEvents],
      metricFilter: {
        kind: "numeric",
        filter: {
          fieldName: GA_METRICS.keyEvents,
          operation: "GREATER_THAN",
          value: 0,
        },
      },
      limit: 100,
      offset: 0,
    });

    const landing = await transport.runReport(propertyId, {
      ...window,
      dimensions: [],
      metrics: [GA_METRICS.sessions],
      dimensionFilter: organicChannelFilter,
      totals: true,
      limit: 1,
      offset: 0,
    });
    const notSet = await transport.runReport(propertyId, {
      ...window,
      dimensions: [GA_DIMENSIONS.landingPage],
      metrics: [GA_METRICS.sessions],
      dimensionFilter: and(organicChannelFilter, {
        kind: "string",
        filter: {
          fieldName: GA_DIMENSIONS.landingPage,
          matchType: "EXACT",
          value: "(not set)",
        },
      }),
      limit: 1,
      offset: 0,
    });
    const totalSessions =
      landing.totals?.[0] ?? landing.rows[0]?.metrics[0] ?? 0;
    const notSetSessions = notSet.rows[0]?.metrics[0] ?? 0;

    return {
      total: 1,
      metadata: [
        daily.metadata,
        keyEvents.metadata,
        landing.metadata,
        notSet.metadata,
      ],
      rows: [
        {
          receivesData: withSessions.length > 0,
          lastDayWithSessions: lastDay
            ? `${lastDay.slice(0, 4)}-${lastDay.slice(4, 6)}-${lastDay.slice(6, 8)}`
            : null,
          keyEventsConfigured: keyEvents.rows.length > 0,
          keyEventNames: keyEvents.rows.map((row) => row.dimensions[0] ?? ""),
          notSetLandingShare:
            totalSessions > 0 ? notSetSessions / totalSessions : 0,
        },
      ],
    };
  },
};

export function mergeMetadata(items: GaReportMetadata[]): string[] {
  const codes: string[] = [];
  if (items.some((m) => m.sampled)) codes.push("sampled");
  if (items.some((m) => m.thresholded)) codes.push("thresholded");
  if (items.some((m) => m.otherRow)) codes.push("other_row");
  return codes;
}

/** Keyed by the project's property row, not by Google's property id. */
function cacheKey(
  propertyRowId: number,
  report: AnalyticsReportKey,
  params: AnalyticsReportParams,
) {
  const hash = createHash("sha256")
    .update(
      JSON.stringify([
        params.startDate,
        params.endDate,
        params.limit,
        params.offset,
        // `acquisition` ignores the channel filter, so its answers share a key.
        report === "acquisition" ? true : params.organicOnly,
      ]),
    )
    .digest("hex")
    .slice(0, 24);
  return `ga:report:${propertyRowId}:${report}:${hash}`;
}

export type RunReportDeps = {
  cache?: ReportCache;
  /** Replaces the Redis rate limiter, for tests. */
  limiter?: GaRateLimiter;
  now?: () => Date;
};

/**
 * One live report, cached for an hour under property, report and parameters.
 * A quota error from Google becomes a 429 with a message the UI can show.
 */
export async function runAnalyticsReport(
  userId: string,
  projectCuid: string,
  report: AnalyticsReportKey,
  params: AnalyticsReportParams,
  deps: RunReportDeps = {},
): Promise<AnalyticsReportResult> {
  if (!ANALYTICS_REPORT_KEYS.includes(report)) {
    throw new ServiceError(404, "Unknown analytics report");
  }
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const property = await analyticsSourceRepo.findByProjectIdWithConnection(
    project.id,
  );
  const gate = gateOfSource(property);
  if (property && gate !== "missing") {
    const source = analyticsSource(property.provider);
    if (!source.liveReports) {
      throw analyticsError(
        422,
        "analytics_report_not_supported",
        "reportNotSupported",
        { source: source.name },
        { supportedReports: [...ARCHIVE_REPORT_KEYS] },
      );
    }
  }
  if (gate === "missing" || !property?.gaConnection) {
    throw new ServiceError(409, "Google Analytics is not connected", {
      code: "analytics_not_connected",
    });
  }
  if (gate === "reauth") {
    throw new ServiceError(
      409,
      "Google authorization expired. Reconnect Google Analytics.",
      { code: "analytics_reauth_required" },
    );
  }

  const cache = deps.cache ?? redisCache;
  const key = cacheKey(property.id, report, params);
  const hit = await cache.get(key).catch(() => null);
  if (hit) {
    return { ...(JSON.parse(hit) as AnalyticsReportResult), cached: true };
  }

  try {
    const transport = withGaRateLimit(
      await getGaTransport(property.gaConnection),
      deps.limiter,
    );
    const result = await DEFINITIONS[report]({
      transport,
      propertyId: property.siteId,
      params,
    });
    const answer: AnalyticsReportResult = {
      rows: result.rows,
      total: result.total,
      cached: false,
      fetchedAt: (deps.now?.() ?? new Date()).toISOString(),
      notes: mergeMetadata(result.metadata),
    };
    await cache
      .set(key, JSON.stringify(answer), REPORT_CACHE_SECONDS)
      .catch(() => undefined);
    return answer;
  } catch (error) {
    if (error instanceof GaClientError) {
      // Google's own quota and our per-property limiter are different
      // problems: the first one needs a pause, the second one a retry soon.
      if (error.code === "QUOTA_ERROR") {
        throw new ServiceError(
          429,
          ANALYTICS_MESSAGES.quotaExceeded.en,
          analyticsMessageData("quotaExceeded", "analytics_quota_exceeded"),
        );
      }
      if (error.code === "RATE_LIMIT") {
        throw new ServiceError(
          429,
          ANALYTICS_MESSAGES.rateLimited.en,
          analyticsMessageData("rateLimited", "analytics_rate_limited"),
        );
      }
      if (error.code === "AUTH_ERROR") {
        // Google refused the grant: the settings card must say so too.
        await gaConnectionRepo
          .markReauthRequired(property.gaConnection.id)
          .catch(() => undefined);
        throw new ServiceError(
          409,
          "Google authorization expired. Reconnect Google Analytics.",
          { code: "analytics_reauth_required" },
        );
      }
      if (error.code === "PERMISSION_ERROR") {
        throw new ServiceError(
          422,
          "The Google account has no access to this analytics property",
          { code: "analytics_property_not_accessible" },
        );
      }
    }
    throw error;
  }
}

export type { GaReportResponse };
