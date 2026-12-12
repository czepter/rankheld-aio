/**
 * The errors every analytics source throws, so the sync, the connect flow and
 * the workers handle them without knowing which source they talk to.
 */

export type AnalyticsErrorCode =
  | "AUTH_ERROR"
  | "QUOTA_ERROR"
  | "PERMISSION_ERROR"
  | "PROPERTY_NOT_FOUND"
  | "QUERY_ERROR"
  | "RATE_LIMIT";

export class AnalyticsClientError extends Error {
  constructor(
    message: string,
    public code: AnalyticsErrorCode,
  ) {
    super(message);
    this.name = "AnalyticsClientError";
  }
}

/** The stored grant or token no longer works; only the user can fix that. */
export function isAnalyticsReauthError(error: unknown): boolean {
  return error instanceof AnalyticsClientError && error.code === "AUTH_ERROR";
}
