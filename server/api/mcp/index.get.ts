import { canonicalIssuer } from "#server/utils/mcp/metadata";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";
import { requireMcpBearerAuth } from "#server/utils/mcp/auth";
import { RANKHELD_MCP_INSTRUCTIONS } from "#server/utils/mcp/server";

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig();
  const baseUrl =
    config.public.betterAuthUrl ||
    process.env.BETTER_AUTH_URL ||
    "http://localhost:9999";
  const metadataUrl = `${canonicalIssuer(baseUrl)}/.well-known/oauth-protected-resource`;

  try {
    await requireMcpBearerAuth(
      getHeader(event, "authorization") ?? undefined,
      createPostgresMcpOAuthStore(),
      getMcpTokenIssuerOptions(config),
      metadataUrl,
    );

    return {
      name: "rankheld",
      version: "0.1.0",
      instructions: RANKHELD_MCP_INSTRUCTIONS,
    };
  } catch (error) {
    const typed = error as Error & {
      statusCode?: number;
      headers?: Record<string, string>;
    };
    for (const [key, value] of Object.entries(typed.headers ?? {})) {
      setHeader(event, key, value);
    }
    throw createError({
      statusCode: typed.statusCode ?? 500,
      message: typed.message,
    });
  }
});
