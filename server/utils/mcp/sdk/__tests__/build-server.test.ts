import { describe, expect, it, vi } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { buildMcpServer } from "../build-server";
import {
  ADMIN_MCP_TOOL_DEFS,
  ADMIN_MCP_INSTRUCTIONS,
} from "#server/utils/mcp/admin/tool-defs";

describe("buildMcpServer", () => {
  it("registers every admin tool def on the server", () => {
    const registerTool = vi.fn();
    // Inject a fake McpServer factory so we don't need a live transport.
    const server = buildMcpServer({
      instructions: ADMIN_MCP_INSTRUCTIONS,
      toolDefs: ADMIN_MCP_TOOL_DEFS,
      sessionId: "sess-1",
      makeCtx: (extra) => ({
        principal: { kind: "admin", subject: "admin" },
        sessionId: extra.sessionId,
        requestId: extra.requestId,
        secret: "x",
        nowMs: () => 0,
      }),
      audit: { insert: vi.fn() },
      _serverFactory: () => ({ registerTool }) as unknown as McpServer,
    });
    expect(registerTool).toHaveBeenCalledTimes(ADMIN_MCP_TOOL_DEFS.length);
    expect(server).toBeDefined();
  });
});
