import { previewInvitation } from "#server/services/teams/invitations";
import { handleSecretUrlError } from "#server/utils/service-error-http";

/**
 * What the invitation page shows before sign-in: the address to pre-fill and
 * whether it already has an account. The token in the path is the credential;
 * 404 while teams are off.
 */
export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, "token");
  if (!token) throw createError({ statusCode: 404 });
  try {
    return await previewInvitation(token);
  } catch (error) {
    handleSecretUrlError(error);
  }
});
