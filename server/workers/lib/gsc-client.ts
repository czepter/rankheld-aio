import { OAuth2Client } from "google-auth-library";
import { componentLogger } from "#server/infra/logger";
import pLimit from "p-limit";
import type { Redis } from "ioredis";
import type { GscQueryRow } from "~~/shared/types/gsc";
import {
  getRateLimiter,
  type RateLimitResult,
} from "#server/utils/rate-limiter";

const log = componentLogger("gscClient");

export class GscClientError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
  }
}

type GscRequestErrorShape = {
  code?: number | string;
  message?: string;
  response?: {
    status?: number;
    data?: {
      error?:
        | string
        | {
            code?: number;
            message?: string;
            status?: string;
            errors?: { domain?: string; reason?: string }[];
          };
      error_description?: string;
    };
  };
};

const QUOTA_REASONS = new Set([
  "quotaExceeded",
  "rateLimitExceeded",
  "userRateLimitExceeded",
  "dailyLimitExceeded",
  "RESOURCE_EXHAUSTED",
]);

/** Reasons that say a 403 is about access, not about quota. */
const ACCESS_REASONS = new Set([
  "forbidden",
  "insufficientPermissions",
  "accessNotConfigured",
  "PERMISSION_DENIED",
]);

export function classifyGscRequestError(error: unknown): GscClientError {
  const err = error as GscRequestErrorShape;
  const status = err.response?.status ?? Number(err.code);
  const rawError = err.response?.data?.error;
  const googleError = typeof rawError === "string" ? rawError : undefined;
  const details = typeof rawError === "object" ? rawError : undefined;
  const message =
    err.message || googleError || details?.message || "Unknown error";
  // The specific reasons first: a quota refusal can carry PERMISSION_DENIED as
  // its status.
  const reasons = [
    ...(details?.errors?.map((entry) => entry.reason) ?? []),
    details?.status,
  ].filter((reason): reason is string => Boolean(reason));

  if (googleError === "invalid_grant" || message === "invalid_grant") {
    return new GscClientError(
      "Google authorization expired or was revoked. Reconnect Google Search Console.",
      "AUTH_ERROR",
    );
  }
  if (status === 401) {
    return new GscClientError(
      "Unauthorized: token may have expired",
      "AUTH_ERROR",
    );
  }
  if (status === 429 || reasons.some((reason) => QUOTA_REASONS.has(reason))) {
    return new GscClientError(
      `Quota exceeded: ${details?.message ?? message}`,
      "QUOTA_ERROR",
    );
  }
  if (status === 403) {
    if (reasons.some((reason) => ACCESS_REASONS.has(reason))) {
      return new GscClientError(
        `The Google account may not read this property: ${details?.message ?? message}`,
        "ACCESS_DENIED",
      );
    }
    return new GscClientError(
      "Forbidden: quota exceeded or property not accessible",
      "QUOTA_ERROR",
    );
  }
  if (status === 404) {
    return new GscClientError("Property not found", "PROPERTY_NOT_FOUND");
  }
  return new GscClientError(message, "QUERY_ERROR");
}

export function isGscReauthorizationRequiredError(error: unknown): boolean {
  return error instanceof GscClientError && error.code === "AUTH_ERROR";
}

export class GscClient {
  private oauth2Client: OAuth2Client;
  private limiter: ReturnType<typeof pLimit>;

  constructor(
    private readonly accessToken: string,
    private readonly refreshToken: string,
    private readonly redis: Redis,
    private readonly userEmail: string,
  ) {
    this.oauth2Client = new OAuth2Client(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      `${process.env.BETTER_AUTH_URL ?? "http://localhost:9999"}/api/gsc/oauth-callback`,
    );

    this.oauth2Client.setCredentials({
      access_token: accessToken,
      refresh_token: refreshToken,
    });

    // Rate limit to GSC API quotas
    this.limiter = pLimit(1); // 1 request at a time
  }

  /**
   * Record successful sync timestamp (best-effort; never throws so a Redis
   * error cannot discard already-fetched GSC rows).
   */
  async recordSyncTimestamp(propertyId: number): Promise<void> {
    const key = `gsc:property:${propertyId}:last_sync_at`;
    const now = Math.floor(Date.now() / 1000);
    try {
      await this.redis.set(key, now.toString());
      log.debug({ propertyId }, "recorded sync timestamp");
    } catch (error) {
      log.warn(
        { err: error, propertyId },
        "failed to record the sync timestamp; continuing without dropping GSC rows",
      );
    }
  }

  /**
   * Get last successful sync timestamp for a property
   */
  async getLastSyncTimestamp(propertyId: number): Promise<number | null> {
    const key = `gsc:property:${propertyId}:last_sync_at`;
    try {
      const timestamp = await this.redis.get(key);
      return timestamp ? parseInt(timestamp, 10) : null;
    } catch (error) {
      log.error(
        { err: error, propertyId },
        "failed to read the sync timestamp",
      );
      return null;
    }
  }

  async query(
    propertyUrl: string,
    level:
      | "daily"
      | "daily_query"
      | "daily_page"
      | "daily_query_page"
      | "daily_country"
      | "daily_query_country"
      | "daily_page_country",
    startDate: string,
    endDate: string,
    startRow: number = 0,
    propertyId?: number,
  ): Promise<GscQueryRow[]> {
    // Check rate limit before proceeding
    const rateLimitResult = await this.checkRateLimit();

    if (!rateLimitResult.allowed) {
      const waitSeconds =
        rateLimitResult.resetAt - Math.floor(Date.now() / 1000);
      throw new GscClientError(
        `Rate limit exceeded: ${rateLimitResult.remaining} tokens remaining, reset in ${waitSeconds}s`,
        "RATE_LIMIT",
      );
    }

    let rows: GscQueryRow[];
    try {
      // Map level to dimensions
      const dimensionMap = {
        daily: ["date"],
        daily_query: ["date", "query"],
        daily_page: ["date", "page"],
        daily_query_page: ["date", "query", "page"],
        daily_country: ["date", "country"],
        daily_query_country: ["date", "query", "country"],
        daily_page_country: ["date", "page", "country"],
      };

      const response = await this.oauth2Client.request<{
        rows?: GscQueryRow[];
      }>({
        method: "POST",
        url: `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(propertyUrl)}/searchAnalytics/query`,
        data: {
          startDate,
          endDate,
          dimensions: dimensionMap[level],
          rowLimit: 25000,
          startRow,
          dataState: "all",
        },
      });

      rows = (response.data.rows || []) as GscQueryRow[];
    } catch (error) {
      throw classifyGscRequestError(error);
    }

    // Best-effort metadata write: never throw or drop already-fetched rows.
    if (propertyId && startRow === 0) {
      await this.recordSyncTimestamp(propertyId);
    }

    return rows;
  }

  private async checkRateLimit(): Promise<RateLimitResult> {
    try {
      const rateLimiter = await getRateLimiter();
      // GSC API: ~385 requests per day, spread over 86400 seconds = ~1 req per 224 seconds
      // Use 1000 req/hour = 16667 req/day as generous limit
      return await rateLimiter.checkRateLimit(
        this.userEmail,
        1, // 1 token per request
        1000, // 1000 tokens per window
        3600, // 1 hour window
      );
    } catch (error) {
      // The account address is deliberately not a field: it is the customer's
      // Google login, and it is not needed to act on this.
      log.error({ err: error }, "GSC rate limit check failed");
      // On error, treat as rate-limited to avoid quota exhaustion
      throw new GscClientError(
        "Rate limit check failed: could not verify quota",
        "RATE_LIMIT_CHECK_ERROR",
      );
    }
  }
}
