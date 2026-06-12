import {
  buildMcpProtectedResourceMetadata,
  mcpOAuthBaseUrl,
} from "#server/utils/mcp/metadata";

export default defineEventHandler(() =>
  buildMcpProtectedResourceMetadata(mcpOAuthBaseUrl(useRuntimeConfig())),
);
