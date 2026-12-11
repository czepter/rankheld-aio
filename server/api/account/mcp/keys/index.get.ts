import { listApiKeys } from "#server/services/mcp/api-keys";
import { auth } from "#server/utils/auth";
import type { McpApiKeyListResponse } from "~~/shared/utils/mcp-api-keys";

// A browser session only: Better Auth reads the session cookie, so neither an
// API key nor an OAuth access token gets in here.
export default defineEventHandler(
  async (event): Promise<McpApiKeyListResponse> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    return listApiKeys(session.user.id);
  },
);
