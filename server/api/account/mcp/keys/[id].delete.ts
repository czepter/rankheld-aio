import { revokeApiKey } from "#server/services/mcp/api-keys";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event): Promise<{ ok: true }> => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  try {
    await revokeApiKey(session.user.id, getRouterParam(event, "id") ?? "");
    return { ok: true };
  } catch (error) {
    handleServiceError(error);
  }
});
