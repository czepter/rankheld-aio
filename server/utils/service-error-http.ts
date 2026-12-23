import { createError } from "h3";

import { ServiceError } from "#server/services/errors";
import { ComparisonUnavailableError } from "#server/services/page-comparison/errors";
import { BacklinksGateError } from "#server/services/backlinks/errors";
import { ProviderError } from "#server/services/provider/errors";

/**
 * The single ServiceError -> HTTP translation for every Nitro endpoint.
 *
 * Before this helper the translation lived in ~50 hand-copied catch blocks,
 * and they had drifted: the majority suppressed `error.message` on 5xx, but
 * seven endpoints (`projects/index.post`, `projects/[cuid]/gsc-connect.post`,
 * `gsc/oauth-start.get`, `gsc/oauth-callback.get`,
 * `gsc/connections/[id]/sites.get`, `admin/users/[id].get`,
 * `admin/users/[id].delete`) forwarded it unconditionally, so an internal 500
 * message reached the client. A convention that lives in fifty copies is not
 * a convention — it is fifty chances to get it wrong, and seven of them had
 * been taken.
 *
 * The rule: a 4xx message is a contract the client is meant to read
 * ("Project not found", "Keyword already tracked"), so it is forwarded. A 5xx
 * message is internal — a driver string, a constraint name, a stack-adjacent
 * detail — so only the status code goes out.
 *
 * A `ProviderError` sends the status and `data: { code }` and nothing else,
 * also below 500: its message names the provider, the endpoint and the
 * provider's own text. The code is a public enum (`provider_not_configured`,
 * `provider_out_of_balance`, `provider_rate_limited`, `provider_timeout`,
 * `provider_failed`) a client acts on. A `BacklinksGateError` adds its two
 * codes to a 5xx the same way.
 *
 * Anything that is not a ServiceError is rethrown untouched: Nitro's own
 * `createError` results, and genuine unexpected throws, must not be
 * reinterpreted here.
 *
 * Return type is `never` so a `catch (error) { handleServiceError(error); }`
 * body type-checks as exhaustive without a redundant `throw` after the call.
 */
export function handleServiceError(error: unknown): never {
  if (error instanceof ProviderError) {
    throw createError({
      statusCode: error.statusCode,
      data: { code: error.code },
    });
  }
  if (error instanceof ServiceError) {
    throw createError(
      error.statusCode < 500
        ? {
            statusCode: error.statusCode,
            statusMessage: error.message,
            ...(error.data && { data: error.data }),
          }
        : {
            statusCode: error.statusCode,
            // The two states of backlink data (not enabled, not activated).
            ...(error instanceof BacklinksGateError && {
              data: { code: error.code },
            }),
            // The two refusals of a comparison: queue full, queue unavailable.
            ...(error instanceof ComparisonUnavailableError && {
              data: error.publicData,
            }),
          },
    );
  }
  throw error;
}

/**
 * For a route whose URL holds a secret. An unexpected error must not reach
 * Nitro as unhandled, which prints the URL to the console. As the cause of our
 * own 500 it goes to the request logger and the error tracker instead, which
 * both redact the path.
 *
 * `failureData` is sent as the `data` of a 5xx answer; a 4xx keeps its own.
 */
export function handleSecretUrlError(
  error: unknown,
  failureData?: object,
): never {
  const known =
    error instanceof ServiceError || error instanceof ProviderError
      ? error
      : null;
  if (known && (!failureData || known.statusCode < 500)) {
    handleServiceError(known);
  }
  throw createError({
    statusCode: known?.statusCode ?? 500,
    data: failureData,
    cause: error,
  });
}
