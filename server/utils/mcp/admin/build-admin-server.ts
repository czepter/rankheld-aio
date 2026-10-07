import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { buildMcpServer } from "#server/utils/mcp/sdk/build-server";
import type { McpSessionRecord } from "#server/utils/mcp/sdk/session-manager";
import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";
import { createAdminMcpAuditRepository } from "#server/utils/mcp/admin/audit";
import { getAdminMcpConfirmSecret } from "#server/utils/mcp/oauth-runtime";
import {
  ADMIN_MCP_TOOL_DEFS,
  ADMIN_MCP_INSTRUCTIONS,
} from "#server/utils/mcp/admin/tool-defs";

export function buildAdminMcpServer(
  record: McpSessionRecord,
  sessionId: string,
): McpServer {
  if (record.principal.kind !== "admin") {
    throw new Error("buildAdminMcpServer requires an admin principal");
  }
  const principal = record.principal;

  // HMAC key for destructive tools' confirm tokens, derived from the MCP JWT
  // secret (see getAdminMcpConfirmSecret). Read once per session build rather
  // than captured at module load, so a rotated secret takes effect on the
  // next session.
  const secret = getAdminMcpConfirmSecret(useRuntimeConfig());

  return buildMcpServer({
    instructions: ADMIN_MCP_INSTRUCTIONS,
    toolDefs: ADMIN_MCP_TOOL_DEFS,
    sessionId,
    audit: createAdminMcpAuditRepository(),
    makeCtx: (extra): ToolRunContext => ({
      principal,
      sessionId: extra.sessionId,
      requestId: extra.requestId,
      secret,
      nowMs: () => Date.now(),
    }),
  });
}
