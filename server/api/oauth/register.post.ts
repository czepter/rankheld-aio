import { matchKnownOrigin } from "#server/utils/mcp/known-clients";
import { toOAuthErrorResponse } from "#server/utils/mcp/oauth-error";
import { createPostgresMcpOAuthStore } from "#server/utils/mcp/oauth-store";
import { registerMcpClient } from "#server/utils/mcp/oauth";

export default defineEventHandler(async (event) => {
  try {
    const body = (await readBody(event)) ?? {};
    const verifiedOrigin = matchKnownOrigin(
      getHeader(event, "origin") ?? getHeader(event, "referer"),
      body?.redirect_uris,
    );
    const registration = await registerMcpClient(
      body,
      createPostgresMcpOAuthStore(),
      verifiedOrigin,
    );
    setResponseStatus(event, 201);
    return registration;
  } catch (error) {
    const { statusCode, body } = toOAuthErrorResponse(error);
    setResponseStatus(event, statusCode);
    return body;
  }
});
