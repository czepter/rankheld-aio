import { isDataForSeoConfigured } from "#server/infra/provider/dataforseo-http";
import { ProviderError } from "#server/services/provider/errors";

/**
 * Throws `provider_not_configured` when DataForSEO has no credentials, before a
 * request is built or sent. Every path that spends provider money (the gateway
 * and both queue enqueue paths) calls this first, so a blank login is a clear
 * error instead of an empty Basic header answered with a 401.
 */
export function assertProviderConfigured(): void {
  if (!isDataForSeoConfigured()) {
    throw new ProviderError(
      "provider_not_configured",
      "DataForSEO credentials are not configured",
    );
  }
}

/** For pages that say "not set up" before anyone presses a paid button. */
export function isProviderConfigured(): boolean {
  return isDataForSeoConfigured();
}
