import { auth } from "#server/utils/auth";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const consents =
    await createPostgresMcpOAuthStore().listActiveConsentsForUser(
      session.user.id,
    );

  return {
    consents: consents.map((consent) => ({
      id: consent.id,
      clientId: consent.clientId,
      clientName: consent.clientName,
      verifiedOrigin: consent.verifiedOrigin,
      scope: consent.scope,
      createdAt: consent.createdAt,
    })),
  };
});
