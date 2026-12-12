import { createError } from "h3";

import { ServiceError } from "#server/services/errors";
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
 * One exception to "a 5xx sends only the status": a `ProviderError` also sends
 * `data: { code }`. The code is a public enum (`provider_not_configured`,
 * `provider_out_of_balance`, `provider_rate_limited`, `provider_timeout`,
 * `provider_failed`) a client acts on; the message stays internal. A
 * `BacklinksGateError` does the same with its two codes.
 *
 * Anything that is not a ServiceError is rethrown untouched: Nitro's own
 * `createError` results, and genuine unexpected throws, must not be
 * reinterpreted here.
 *
 * Return type is `never` so a `catch (error) { handleServiceError(error); }`
 * body type-checks as exhaustive without a redundant `throw` after the call.
 */
export function handleServiceError(error: unknown): never {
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
            ...(error instanceof ProviderError && {
              data: { code: error.code },
            }),
            // The two states of backlink data (not enabled, not activated).
            ...(error instanceof BacklinksGateError && {
              data: { code: error.code },
            }),
          },
    );
  }
  throw error;
}
