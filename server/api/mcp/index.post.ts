import {
  canonicalIssuer,
  canonicalMcpResource,
} from "#server/utils/mcp/metadata";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";
import {
  handleMcpJsonRpc,
  isMcpJsonRpcNoResponse,
} from "#server/utils/mcp/server";
import { createRankheldMcpToolHandlers } from "#server/utils/mcp/tools/handlers";

function protectedResourceMetadataUrl(baseUrl: string) {
  return `${canonicalIssuer(baseUrl)}/.well-known/oauth-protected-resource`;
}

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig();
  const baseUrl =
    config.public.betterAuthUrl ||
    process.env.BETTER_AUTH_URL ||
    "http://localhost:9999";

  try {
    const response = await handleMcpJsonRpc(await readBody(event), {
      authorization: getHeader(event, "authorization") ?? undefined,
      store: createPostgresMcpOAuthStore(),
      tokenOptions: getMcpTokenIssuerOptions(config),
      metadataUrl: protectedResourceMetadataUrl(baseUrl),
      toolHandlers: createRankheldMcpToolHandlers(),
    });

    if (isMcpJsonRpcNoResponse(response)) {
      return sendNoContent(event, 202);
    }

    return response;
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
