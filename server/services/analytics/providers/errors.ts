/**
 * The errors every analytics source throws, so the sync, the connect flow and
 * the workers handle them without knowing which source they talk to. Messages
 * are fixed texts: nothing a source answers is ever copied into one.
 */

export type AnalyticsErrorCode =
  | "AUTH_ERROR"
  | "QUOTA_ERROR"
  | "PERMISSION_ERROR"
  | "PROPERTY_NOT_FOUND"
  | "QUERY_ERROR"
  | "RATE_LIMIT"
  /** The source's plan does not include API access. */
  | "PLAN_REQUIRED"
  /** The installation is too old for API keys. */
  | "VERSION_UNSUPPORTED"
  | "BASE_URL_REDIRECTS"
  | "BASE_URL_NOT_ALLOWED"
  | "UNREACHABLE"
  | "TOO_LARGE";

export class AnalyticsClientError extends Error {
  constructor(
    message: string,
    public code: AnalyticsErrorCode,
    /** For `BASE_URL_REDIRECTS`: the host the answer pointed to. */
    public targetHost?: string,
  ) {
    super(message);
    this.name = "AnalyticsClientError";
  }
}

/** The stored grant or token no longer works; only the user can fix that. */
export function isAnalyticsReauthError(error: unknown): boolean {
  return error instanceof AnalyticsClientError && error.code === "AUTH_ERROR";
}

/** Errors a retry of the same job cannot resolve. */
export function isPermanentAnalyticsError(code: AnalyticsErrorCode): boolean {
  return (
    code === "PERMISSION_ERROR" ||
    code === "PROPERTY_NOT_FOUND" ||
    code === "PLAN_REQUIRED" ||
    code === "VERSION_UNSUPPORTED" ||
    code === "BASE_URL_REDIRECTS" ||
    code === "BASE_URL_NOT_ALLOWED"
  );
}
