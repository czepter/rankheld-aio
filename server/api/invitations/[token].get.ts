import { previewInvitation } from "#server/services/teams/invitations";
import { clientAddressOf } from "#server/utils/client-address";
import { invitationPreviewRetryAfterSeconds } from "#server/utils/invitation-rate-limit";
import { handleSecretUrlError } from "#server/utils/service-error-http";

/**
 * What the invitation page shows before sign-in: the address to pre-fill and
 * whether it already has an account. The token in the path is the credential;
 * 404 while teams are off.
 */
export default defineEventHandler(async (event) => {
  setResponseHeader(event, "cache-control", "private, no-store");
  setResponseHeader(event, "referrer-policy", "no-referrer");
  setResponseHeader(event, "x-robots-tag", "noindex, nofollow");

  const retryAfter = await invitationPreviewRetryAfterSeconds(
    clientAddressOf(event),
  );
  if (retryAfter !== null) {
    setResponseHeader(event, "retry-after", retryAfter);
    throw createError({
      statusCode: 429,
      statusMessage: "Too many requests",
    });
  }

  const token = getRouterParam(event, "token");
  if (!token) throw createError({ statusCode: 404 });
  try {
    return await previewInvitation(token);
  } catch (error) {
    handleSecretUrlError(error);
  }
});
