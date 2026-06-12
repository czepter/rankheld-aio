import {
  buildMcpAuthorizationServerMetadata,
  mcpOAuthBaseUrl,
} from "#server/utils/mcp/metadata";

export default defineEventHandler(() =>
  buildMcpAuthorizationServerMetadata(mcpOAuthBaseUrl(useRuntimeConfig())),
);
