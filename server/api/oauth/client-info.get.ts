import { auth } from "#server/utils/auth";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const query = getQuery(event);
  const clientId =
    typeof query.client_id === "string" ? query.client_id : undefined;
  if (!clientId) {
    throw createError({ statusCode: 400, message: "client_id is required" });
  }

  const client = await createPostgresMcpOAuthStore().findClient(clientId);
  if (!client || client.revokedAt) {
    throw createError({ statusCode: 404, message: "Unknown OAuth client" });
  }

  return {
    clientName: client.clientName,
    verifiedOrigin: client.verifiedOrigin,
    redirectHosts: [
      ...new Set(
        client.redirectUris.flatMap((uri) => {
          try {
            return [new URL(uri).host];
          } catch {
            return [];
          }
        }),
      ),
    ],
  };
});
