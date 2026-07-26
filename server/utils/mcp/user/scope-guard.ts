import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";
import type { McpScope } from "#server/utils/mcp/metadata";
import type { McpRequestAuth } from "#server/utils/mcp/auth";

export function requireUserScope(ctx: ToolRunContext, scope: McpScope): void {
  const p = ctx.principal;
  if (p.kind !== "user" || !p.scopes.includes(scope)) {
    throw Object.assign(new Error(`Missing required scope: ${scope}`), {
      statusCode: 403,
    });
  }
}

export function userAuthFromCtx(ctx: ToolRunContext): McpRequestAuth {
  const p = ctx.principal;
  if (p.kind !== "user")
    throw new Error("User tool invoked without a user principal");
  return {
    userId: p.userId,
    clientId: p.clientId,
    scopes: p.scopes as McpScope[],
    resource: "",
    tokenId: "",
  };
}
