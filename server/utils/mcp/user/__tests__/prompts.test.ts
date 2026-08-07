import { describe, expect, it } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerRankheldPrompts } from "../prompts";

function getPrompt(
  server: McpServer,
  name: string,
  args: Record<string, unknown>,
) {
  return (
    server as unknown as {
      _registeredPrompts: Record<string, { callback: (a: unknown) => unknown }>;
    }
  )._registeredPrompts[name].callback(args);
}

describe("registerRankheldPrompts", () => {
  it("registers analyze-seo-drop that references the project and range", async () => {
    const server = new McpServer({ name: "t", version: "0" });
    registerRankheldPrompts(server);
    const result = (await getPrompt(server, "analyze-seo-drop", {
      project_cuid: "p1",
      from: "2026-01-01",
      to: "2026-02-01",
    })) as { messages: { content: { text: string } }[] };
    expect(result.messages[0]!.content.text).toContain("p1");
    expect(result.messages[0]!.content.text).toContain("2026-01-01");
  });

  it("registers weekly-performance-review that references the project", async () => {
    const server = new McpServer({ name: "t", version: "0" });
    registerRankheldPrompts(server);
    const result = (await getPrompt(server, "weekly-performance-review", {
      project_cuid: "p1",
    })) as { messages: { content: { text: string } }[] };
    expect(result.messages[0]!.content.text).toContain("p1");
  });
});
