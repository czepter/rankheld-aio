import { DataForSeoTransportError } from "#server/infra/provider/dataforseo-http";
import {
  classifyHttpStatus,
  ProviderError,
} from "#server/services/provider/errors";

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
        false,
      );
    case "connection":
      // Failed before the request was sent: cannot have been billed.
      return new ProviderError("provider_failed", error.message, null, false);
    case "connection_lost":
      // The connection broke after the request may have been sent.
      return new ProviderError("provider_failed", error.message, null, true);
  }
}
