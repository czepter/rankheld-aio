import { toOAuthErrorResponse } from "#server/utils/mcp/oauth-error";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { registerMcpClient } from "#server/utils/mcp/oauth";

export default defineEventHandler(async (event) => {
  try {
    const body = await readBody(event);
    const registration = await registerMcpClient(
      body,
      createPostgresMcpOAuthStore(),
    );
    setResponseStatus(event, 201);
    return registration;
  } catch (error) {
    const { statusCode, body } = toOAuthErrorResponse(error);
    setResponseStatus(event, statusCode);
    return body;
  }
});
