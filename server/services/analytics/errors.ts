import { ServiceError } from "#server/services/errors";

import {
  analyticsMessageData,
  type AnalyticsMessageKey,
  type AnalyticsMessageValues,
} from "./messages";
import { AnalyticsClientError } from "./providers/errors";

/**
 * A `ServiceError` with both translations. Always a 4xx: a 5xx loses its
 * message and data on the way out.
 */
export function analyticsError(
  statusCode: number,
  code: string,
  key: AnalyticsMessageKey,
  values: AnalyticsMessageValues = {},
  data: Record<string, unknown> = {},
): ServiceError {
  const message = analyticsMessageData(key, code, values);
  return new ServiceError(statusCode, message.messages.en, {
    ...message,
    ...data,
  });
}

/**
 * What a failed call to a token source means to the user. `token` is the
 * moment a token is being entered; afterwards a refused one needs replacing.
 */
export function throwTokenSourceError(
  error: unknown,
  source: string,
  at: "token" | "use",
): never {
  if (!(error instanceof AnalyticsClientError)) throw error;
  const values = { source };
  switch (error.code) {
    case "AUTH_ERROR":
      throw at === "token"
        ? analyticsError(422, "analytics_token_invalid", "tokenInvalid", values)
        : analyticsError(
            422,
            "analytics_reauth_required",
            "reauthRequired",
            values,
          );
    case "PERMISSION_ERROR":
    case "PROPERTY_NOT_FOUND":
      throw analyticsError(
        422,
        "analytics_property_not_accessible",
        "siteNotAccessible",
        values,
      );
    case "QUOTA_ERROR":
      throw analyticsError(429, "analytics_quota_exceeded", "quotaExceeded");
    case "RATE_LIMIT":
      throw analyticsError(429, "analytics_rate_limited", "rateLimited");
    case "PLAN_REQUIRED":
      throw analyticsError(
        422,
        "analytics_plan_required",
        "planRequired",
        values,
      );
    case "VERSION_UNSUPPORTED":
      throw analyticsError(
        422,
        "analytics_version_unsupported",
        "versionUnsupported",
        values,
      );
    case "BASE_URL_REDIRECTS":
      throw analyticsError(
        422,
        "analytics_base_url_redirects",
        "baseUrlRedirects",
        { host: error.targetHost ?? "?" },
        { targetHost: error.targetHost ?? null },
      );
    case "BASE_URL_NOT_ALLOWED":
      throw analyticsError(
        422,
        "analytics_base_url_not_allowed",
        "baseUrlNotAllowed",
      );
    case "UNREACHABLE":
      throw analyticsError(422, "analytics_unreachable", "unreachable", values);
    case "TOO_LARGE":
    case "QUERY_ERROR":
      throw analyticsError(
        422,
        "analytics_request_failed",
        "requestFailed",
        values,
      );
  }
}
