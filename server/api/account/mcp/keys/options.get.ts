import { getApiKeyOptions } from "#server/services/mcp/api-keys";
import { auth } from "#server/utils/auth";
import type { McpApiKeyOptionsResponse } from "~~/shared/utils/mcp-api-keys";

export default defineEventHandler(
  async (event): Promise<McpApiKeyOptionsResponse> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    return getApiKeyOptions(session.user.id);
  },
);
