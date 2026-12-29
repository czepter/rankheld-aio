import { clientAddressOf } from "#server/utils/client-address";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { hashToken } from "#server/utils/mcp/crypto";
import { oauthTokenRetryAfterSeconds } from "#server/utils/mcp/oauth-token-rate-limit";
import {
  PayloadTooLargeError,
  readBoundedFormOrJsonBody,
} from "#server/utils/read-bounded-body";

/** Maximum request body size accepted by the OAuth 2.0 revocation endpoint. */
export const OAUTH_REVOKE_MAX_BODY_BYTES = 16 * 1024;

export default defineEventHandler(async (event) => {
  const retryAfter = await oauthTokenRetryAfterSeconds(
    "revoke",
    clientAddressOf(event),
  );
  if (retryAfter !== null) {
    setResponseHeader(event, "retry-after", retryAfter);
    throw createError({
      statusCode: 429,
      statusMessage: "Too many requests",
    });
  }

  let body: Record<string, unknown>;
  try {
    body = await readBoundedFormOrJsonBody(event, OAUTH_REVOKE_MAX_BODY_BYTES);
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      throw createError({ statusCode: 413, message: "Payload too large" });
    }
    throw error;
  }

  if (typeof body.token !== "string" || !body.token) {
    throw createError({ statusCode: 400, message: "token is required" });
  }

  await createPostgresMcpOAuthStore().revokeRefreshToken(
    hashToken(body.token),
    new Date(),
  );

  return { ok: true };
});
