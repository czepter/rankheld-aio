import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { buildMcpServer } from "#server/utils/mcp/sdk/build-server";
import type { McpSessionRecord } from "#server/utils/mcp/sdk/session-manager";
import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";
import { RANKHELD_MCP_INSTRUCTIONS } from "#server/utils/mcp/server";
import { getMcpTokenIssuerOptions } from "#server/utils/mcp/oauth-runtime";
import { RANKHELD_USER_TOOL_DEFS } from "./tool-defs";
import { createUserMcpAuditRepository } from "./audit";

export function buildUserMcpServer(record: McpSessionRecord, sessionId: string): McpServer {
  if (record.principal.kind !== "user") {
    throw new Error("buildUserMcpServer requires a user principal");
  }
  const principal = record.principal;
  const secret = getMcpTokenIssuerOptions(useRuntimeConfig()).secret;

  const server = buildMcpServer({
    serverInfo: { name: "rankheld", version: "0.1.0" },
    instructions: RANKHELD_MCP_INSTRUCTIONS,
    toolDefs: RANKHELD_USER_TOOL_DEFS,
    sessionId,
    audit: createUserMcpAuditRepository(principal),
    makeCtx: (extra): ToolRunContext => ({
      principal,
      sessionId: extra.sessionId,
      requestId: extra.requestId,
      secret,
      nowMs: () => Date.now(),
    }),
  });
  // Prompts, resources and completions are attached in Task 5.
  return server;
}
