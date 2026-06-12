import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { registerMcpClient } from "#server/utils/mcp/oauth";

export default defineEventHandler(async (event) => {
  const body = await readBody(event);
  setResponseStatus(event, 201);
  return registerMcpClient(body, createPostgresMcpOAuthStore());
});
