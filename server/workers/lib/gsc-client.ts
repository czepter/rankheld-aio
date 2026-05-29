import { google } from "googleapis";
import pLimit from "p-limit";
import type { Redis } from "ioredis";
import type { GscQueryRow } from "~/shared/types/gsc";

export class GscClientError extends Error {
  constructor(
    message: string,
    public code: string,
  ) {
    super(message);
  }
}

export class GscClient {
  private oauth2Client: InstanceType<typeof google.auth.OAuth2>;
  private limiter: ReturnType<typeof pLimit>;

  constructor(
    private readonly accessToken: string,
    private readonly refreshToken: string,
    private readonly redis: Redis,
    private readonly userEmail: string,
  ) {
    this.oauth2Client = new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      `${process.env.NUXT_PUBLIC_APP_URL}/api/gsc/oauth-callback`,
    );

    this.oauth2Client.setCredentials({
      access_token: accessToken,
      refresh_token: refreshToken,
    });

    // Rate limit to GSC API quotas
    this.limiter = pLimit(1); // 1 request at a time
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
  ): Promise<GscQueryRow[]> {
    // Check rate limit before proceeding
    await this.acquireRateLimit();

    try {
      const webmasters = google.webmasters({
        version: "v3",
        auth: this.oauth2Client,
      });

      // Map level to dimensions
      const dimensionMap = {
        daily: [],
        daily_query: ["query"],
        daily_page: ["page"],
        daily_query_page: ["query", "page"],
        daily_country: ["country"],
        daily_query_country: ["query", "country"],
        daily_page_country: ["page", "country"],
      };

      const response = await webmasters.searchanalytics.query({
        siteUrl: propertyUrl,
        requestBody: {
          startDate,
          endDate,
          dimensions: dimensionMap[level],
          rowLimit: 25000,
          startRow,
          dataState: "final",
        },
      });

      return (response.data.rows || []) as GscQueryRow[];
    } catch (error) {
      const err = error as { code?: number; message?: string };
      if (err.code === 401) {
        throw new GscClientError(
          "Unauthorized: token may have expired",
          "AUTH_ERROR",
        );
      }
      if (err.code === 403) {
        throw new GscClientError(
          "Forbidden: quota exceeded or property not accessible",
          "QUOTA_ERROR",
        );
      }
      if (err.code === 404) {
        throw new GscClientError("Property not found", "PROPERTY_NOT_FOUND");
      }
      throw new GscClientError(err.message || "Unknown error", "QUERY_ERROR");
    }
  }

  private async acquireRateLimit(): Promise<void> {
    // Implement simple token bucket via Redis
    const key = `gsc:rate-limit:${this.userEmail}`;
    const tokens = await this.redis.incr(key);
    if (tokens === 1) {
      await this.redis.expire(key, 60); // Allow 1 request per minute per user (soft cap)
    }
    if (tokens > 1) {
      throw new GscClientError(
        "Rate limit exceeded: 1 request per minute per user",
        "RATE_LIMIT",
      );
    }
  }
}
