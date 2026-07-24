import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { AdminMcpAuditRepository } from "#server/utils/mcp/admin/audit";
import { wrapTool, type ToolDef, type ToolRunContext } from "./tool-wrapper";

type BuildArgs = {
  instructions: string;
  toolDefs: ToolDef<any>[];
  makeCtx: (extra: { requestId: string }) => ToolRunContext;
  audit: AdminMcpAuditRepository;
  // test seam only
  _serverFactory?: () => McpServer;
};

export function buildMcpServer(args: BuildArgs): McpServer {
  const server =
    args._serverFactory?.() ??
    new McpServer(
      { name: "rankheld-admin-mcp", version: "1.0.0" },
      { instructions: args.instructions },
    );

  for (const def of args.toolDefs) {
    const wrapped = wrapTool(def, { audit: args.audit });
    server.registerTool(
      def.name,
      {
        description: def.description,
        inputSchema: def.inputSchema,
        outputSchema: def.outputSchema,
        annotations: def.annotations,
      },
      async (rawInput: unknown, extra: { requestId: string | number }) => {
        const ctx = args.makeCtx({ requestId: String(extra?.requestId ?? "unknown") });
        // wrapTool's ToolCallResult (Task 4) types structuredContent as `unknown`,
        // while the SDK's CallToolResult requires an object shape. Every def's
        // `run()` resolves to a JSON object, so this narrowing cast is safe.
        return (await wrapped(rawInput, ctx)) as CallToolResult;
      },
    );
  }
  return server;
}
