import { ServiceError } from "#server/services/errors";

/**
 * Errors of the provider gateway (ADR-010).
 *
 * `code` is a public enum: `handleServiceError` forwards it as `data.code` and
 * the MCP error boundary turns it into a fixed message. The message of a 5xx
 * stays internal.
 */
export const PROVIDER_ERROR_CODES = [
  "provider_not_configured",
  "provider_out_of_balance",
  "provider_rate_limited",
  "provider_timeout",
  "provider_failed",
] as const;

export type ProviderErrorCode = (typeof PROVIDER_ERROR_CODES)[number];

const STATUS_BY_CODE: Record<ProviderErrorCode, number> = {
  provider_not_configured: 503,
  provider_out_of_balance: 503,
  provider_rate_limited: 429,
  provider_timeout: 504,
  provider_failed: 502,
};

export class ProviderError extends ServiceError {
  constructor(
    readonly code: ProviderErrorCode,
    message: string,
    /** The provider's own status code, for logs and admin diagnostics. */
    readonly providerStatusCode: number | null = null,
    /** True when the request may have been billed although it failed. */
    readonly possiblyBilled = false,
    /**
     * What the provider billed for the failed request, when it reported an
     * amount. Null: not known (a timeout, or no amount in the answer).
     */
    public billedUsd: number | null = null,
  ) {
    super(STATUS_BY_CODE[code], message, { code });
    this.name = "ProviderError";
  }
}

export function isProviderError(error: unknown): error is ProviderError {
  return error instanceof ProviderError;
}

export const COST_ABOVE_MAX_CODE = "cost_above_max";

/**
 * The estimate's worst case is above the `maxCostUsd` the caller passed. Raised
 * before anything is sent, so the caller can show the real price and ask again.
 */
export class CostAboveMaxError extends ServiceError {
  readonly code = COST_ABOVE_MAX_CODE;
  constructor(
    readonly maxUsd: number,
    readonly maxCostUsd: number,
  ) {
    super(
      422,
      `The estimated maximum cost ${maxUsd} USD is above the allowed ${maxCostUsd} USD`,
      { code: COST_ABOVE_MAX_CODE, maxUsd, maxCostUsd },
    );
    this.name = "CostAboveMaxError";
  }
}

/**
 * Maps a DataForSEO `status_code` (the top-level code of a response or the code
 * of one task) to a gateway code. Checked on 2026-12-11 against the provider's
 * error list (https://docs.dataforseo.com/v3/appendix/errors/):
 *
 * - 40200 "payment required", 40210 "insufficient funds": the balance is empty.
 * - 40202 "rate-limit per minute exceeded", 40209 "too many simultaneous
 *   queries": slow down.
 * - Everything else that is not 20000 is `provider_failed`. That includes
 *   40100 (bad credentials, which an operator must fix), 40203 (a cost limit
 *   the operator set in the provider's panel), 40201 (account paused) and the
 *   5xxxx server errors.
 */
export function classifyDataForSeoStatus(
  statusCode: number | null,
): ProviderErrorCode {
  switch (statusCode) {
    case 40200:
    case 40210:
      return "provider_out_of_balance";
    case 40202:
    case 40209:
      return "provider_rate_limited";
    default:
      return "provider_failed";
  }
}

/**
 * The provider refused every task a scheduled run posted (empty balance, no
 * access). Nothing was billed. The run fails with it, so it shows as failed and
 * the queue retries it.
 */
export function allTasksRefusedError(
  statusCodes: readonly number[],
): ProviderError {
  const first = statusCodes[0] ?? null;
  return new ProviderError(
    classifyDataForSeoStatus(first),
    `the provider refused every task of the run (status ${[
      ...new Set(statusCodes),
    ].join(", ")})`,
    first,
  );
}

/**
 * Whether a failure with this provider status code is one a second attempt can
 * fix: server-side hiccups (5xxxx) and rate limits. Everything else (bad
 * request, auth, balance) would fail the same way again.
 */
export function isTransientDataForSeoStatus(
  statusCode: number | null,
): boolean {
  if (statusCode === null) return false;
  return (
    statusCode === 40202 ||
    statusCode === 40209 ||
    (statusCode >= 50000 && statusCode < 60000 && statusCode !== 50100)
  );
}

/** HTTP status of a failed provider response, mapped like `classifyDataForSeoStatus`. */
export function classifyHttpStatus(httpStatus: number): ProviderErrorCode {
  if (httpStatus === 402) return "provider_out_of_balance";
  if (httpStatus === 429) return "provider_rate_limited";
  return "provider_failed";
}
