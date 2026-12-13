import { UnrecoverableError } from "bullmq";

import { ServiceError } from "#server/services/errors";
import { ProviderError } from "#server/services/provider/errors";

import { UrlValidationError } from "#server/infra/outbound/url-policy";

/**
 * How a worker processor tells BullMQ "do not retry this".
 *
 * Only three processors classified their failures before this module
 * (`gsc-backfill`, `gsc-incremental`, `gsc-freshness-probe`, all for expired
 * OAuth credentials). The other eight rethrew everything, so a job whose
 * failure could never resolve — the page it names was deleted, the URL it was
 * given resolves to a private address — burned its full retry budget and then
 * sat in the failed set looking like a transient outage.
 *
 * The rule is one question: *could the identical job succeed if it ran
 * again?* Two families answer no, and they are the only two this module
 * claims:
 *
 * 1. **The row the job names is gone.** A deleted page/project/property does
 *    not come back. `missingRow` is deliberately message-preserving so the
 *    characterization tests that pin `Project 5 not found` keep passing —
 *    `UnrecoverableError extends Error`, so only the retry behaviour changes.
 *
 * 2. **The URL is permanently unusable.** Not every `UrlValidationError` is
 *    permanent, and treating them alike would be the mirror-image bug: a DNS
 *    lookup that failed because the resolver was briefly unreachable
 *    genuinely should retry. Only the codes that describe the URL itself
 *    (malformed, wrong scheme, no host, credentials, refused port, private or
 *    reserved address) can never come good by waiting.
 *
 * Everything else is returned untouched and keeps its retries. When in doubt
 * a failure stays retryable: a wrongly-retried job wastes a few seconds, a
 * wrongly-dead-lettered one silently drops work.
 */

/**
 * URL-validation codes that describe the URL rather than the network, and so
 * cannot be fixed by trying again. The full set is thrown in
 * server/infra/outbound/url-policy.ts; the ones NOT listed here
 * (`HOSTNAME_NOT_FOUND`, `DNS_LOOKUP_ERROR`, `DNS_RESOLUTION_FAILED`) are
 * conditions a later attempt can legitimately survive.
 */
const PERMANENT_URL_VALIDATION_CODES = new Set([
  "INVALID_URL",
  "INVALID_SCHEME",
  "NO_HOSTNAME",
  "CREDENTIALS_IN_URL",
  "PORT_NOT_ALLOWED",
  "PRIVATE_IP_DETECTED",
]);

export function isPermanentUrlValidationFailure(
  error: unknown,
): error is UrlValidationError {
  return (
    error instanceof UrlValidationError &&
    PERMANENT_URL_VALIDATION_CODES.has(error.code)
  );
}

/**
 * The job names a row that no longer exists. Keeps `message` verbatim so
 * existing assertions on the text are unaffected.
 */
export function missingRow(message: string): UnrecoverableError {
  return new UnrecoverableError(message);
}

/**
 * Worker-side counterpart to `handleServiceError` (server/utils/service-error-http.ts):
 * the one place that decides what a processor's failure means to BullMQ.
 *
 * Returns the error to throw — callers write `throw toJobError(error)` rather
 * than having this throw, so the rethrow stays visible at the call site and
 * TypeScript still sees the catch block as terminating.
 *
 * A `ProviderError` that may have been billed is never retried (see the rule
 * below). A `ServiceError` below 500 is the service layer saying "this input is
 * wrong", which no retry changes; 5xx is "something broke", which a retry
 * might survive.
 */
export function toJobError(error: unknown): unknown {
  if (error instanceof UnrecoverableError) return error;

  if (isPermanentUrlValidationFailure(error)) {
    return new UnrecoverableError(`${error.message} (${error.code})`);
  }

  // A provider call that may have been billed although it failed (timeout,
  // connection lost after sending). Running the job again would send, and pay
  // for, the same request a second time. The recovery paths (the reconcile
  // sweep, the next scheduled run) pick the work up without posting it again.
  if (error instanceof ProviderError && error.possiblyBilled) {
    return new UnrecoverableError(error.message);
  }

  // A provider's 429 is "come back later", not "this input is wrong": the
  // identical job can succeed after the backoff, so it keeps its retries.
  if (error instanceof ProviderError) return error;

  if (error instanceof ServiceError && error.statusCode < 500) {
    return new UnrecoverableError(error.message);
  }

  return error;
}
