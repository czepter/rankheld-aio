import { ServiceError } from "#server/services/errors";

/**
 * The two states in which backlink data is not available (RANKH-54). Both are
 * a 503 with a public `code`; the adapters forward the code although it is a
 * 5xx (`handleServiceError`, `toSafeMcpServiceError`).
 *
 * - `backlinks_not_enabled`: the operator has not switched backlink research on
 *   (`backlinks.enabled`). Nothing was asked of the provider.
 * - `backlinks_not_activated`: the provider answered that the account has not
 *   activated its backlinks product (status 40204). Its own state, not a
 *   failure to retry, and not charged.
 */
export const BACKLINKS_NOT_ENABLED_CODE = "backlinks_not_enabled";
export const BACKLINKS_NOT_ACTIVATED_CODE = "backlinks_not_activated";

export type BacklinksGateCode =
  typeof BACKLINKS_NOT_ENABLED_CODE | typeof BACKLINKS_NOT_ACTIVATED_CODE;

export class BacklinksGateError extends ServiceError {
  constructor(
    readonly code: BacklinksGateCode,
    message: string,
  ) {
    super(503, message, { code });
    this.name = "BacklinksGateError";
  }
}

export function isBacklinksGateError(
  error: unknown,
): error is BacklinksGateError {
  return error instanceof BacklinksGateError;
}
