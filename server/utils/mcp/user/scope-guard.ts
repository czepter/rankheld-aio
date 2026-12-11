import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";
import type { McpScope } from "#server/utils/mcp/metadata";
import type { McpRequestAuth } from "#server/utils/mcp/auth";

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
    projectCuids: p.projectCuids,
  };
}
