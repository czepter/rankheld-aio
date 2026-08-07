import { describe, expect, it } from "vitest";

describe("mcp sdk availability", () => {
  it("imports McpServer and StreamableHTTPServerTransport", async () => {
    const { McpServer } =
      await import("@modelcontextprotocol/sdk/server/mcp.js");
    const { StreamableHTTPServerTransport } =
      await import("@modelcontextprotocol/sdk/server/streamableHttp.js");
    expect(typeof McpServer).toBe("function");
    expect(typeof StreamableHTTPServerTransport).toBe("function");
  });
});
