import { DataForSeoTransportError } from "#server/infra/provider/dataforseo-http";
import {
  classifyHttpStatus,
  ProviderError,
} from "#server/services/provider/errors";

/**
 * HTTP errors a gateway or proxy produces after it may have passed the request
 * on: the provider can have processed and billed it although the answer says
 * otherwise. Every other error status (400, 401, 402, 429, 500, 503) is the
 * provider refusing before it did any work.
 */
const POSSIBLY_BILLED_HTTP_STATUSES = new Set([408, 502, 504]);

export function isPossiblyBilledHttpStatus(status: number | null): boolean {
  return status !== null && POSSIBLY_BILLED_HTTP_STATUSES.has(status);
}

/**
 * Translates a transport failure into the gateway's error. A `ProviderError`
 * passes through; anything that is not a transport error is returned as is, so
 * a caller can `throw toProviderError(error)` in every catch block.
 */
export function toProviderError(error: unknown): unknown {
  if (!(error instanceof DataForSeoTransportError)) return error;
  switch (error.kind) {
    case "not_configured":
      return new ProviderError(
        "provider_not_configured",
        "DataForSEO credentials are not configured",
      );
    case "timeout":
      // A request that timed out may still have been billed.
      return new ProviderError("provider_timeout", error.message, null, true);
    case "http":
      return new ProviderError(
        classifyHttpStatus(error.httpStatus ?? 0),
        error.message,
        error.httpStatus,
        isPossiblyBilledHttpStatus(error.httpStatus),
      );
    case "connection":
      // Failed before the request was sent: cannot have been billed.
      return new ProviderError("provider_failed", error.message, null, false);
    case "connection_lost":
      // The connection broke after the request may have been sent.
      return new ProviderError("provider_failed", error.message, null, true);
  }
}
