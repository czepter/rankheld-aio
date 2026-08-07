import {
  buildMcpProtectedResourceMetadata,
  mcpOAuthBaseUrl,
} from "#server/utils/mcp/metadata";

export default defineEventHandler((event) => {
  const rawResource = event.context.params?.resource ?? "";
  const normalizedResource = `/${rawResource.replace(/^\/+/, "")}`;

  return buildMcpProtectedResourceMetadata(
    mcpOAuthBaseUrl(useRuntimeConfig()),
    normalizedResource,
  );
});
