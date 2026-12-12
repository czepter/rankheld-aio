import { ServiceError } from "#server/services/errors";
import { getRateLimiter } from "#server/utils/rate-limiter";

/**
 * Limits the provider sets per account, shared by every project and user of
 * this installation. A request over the limit is answered by the provider with
 * an error that can still be billed, so the request is held back here instead.
 */

/** Google Ads live endpoints: "no more than 12 requests per minute per account". */
export const ADS_LIVE_REQUESTS_PER_MINUTE = 12;

const WINDOW_SECONDS = 60;

/**
 * Takes one request slot of the Google Ads live endpoints. A token bucket in
 * Redis, so every worker and server process counts on the same budget. When the
 * budget is spent it throws 429 `provider_busy` before anything is sent.
 */
export async function takeAdsLiveSlot(): Promise<void> {
  const limiter = await getRateLimiter();
  const result = await limiter.checkRateLimit(
    "provider:dataforseo-ads-live",
    1,
    ADS_LIVE_REQUESTS_PER_MINUTE,
    WINDOW_SECONDS,
  );
  if (result.allowed) return;
  throw new ServiceError(
    429,
    "The data provider is busy right now; try again in a few seconds",
    {
      code: "provider_busy",
      retryAfterSeconds: Math.ceil(WINDOW_SECONDS / ADS_LIVE_REQUESTS_PER_MINUTE),
    },
  );
}
