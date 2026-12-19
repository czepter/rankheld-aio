import { describe, expect, it, vi, beforeEach } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { buildUserMcpServer } from "../build-user-server";
import type { McpSessionRecord } from "#server/utils/mcp/sdk/session-manager";

beforeEach(() => {
  vi.stubGlobal("useRuntimeConfig", () => ({
    betterAuthSecret: "test-secret",
    public: { betterAuthUrl: "http://localhost:3000" },
  }));
});

const record: McpSessionRecord = {
  principal: {
    kind: "user",
    userId: "u1",
    clientId: "c1",
    scopes: ["rankheld:project:read"],
  },
  ownerInstanceId: "A",
  createdAt: 0,
  lastSeenAt: 0,
};

describe("buildUserMcpServer", () => {
  it("registers the 36 user tools on a rankheld-named server", () => {
    const server = buildUserMcpServer(record, "s1");
    const names = Object.keys(
      (server as unknown as { _registeredTools: Record<string, unknown> })
        ._registeredTools,
    );
    expect(names).toContain("rankheld_list_projects");
    expect(names).toHaveLength(36);
  });

  it("demands a human approval for the billed tools only", async () => {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await buildUserMcpServer(record, "s1").connect(serverSide);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(clientSide);

    const { tools } = await client.listTools();
    const flagged = tools.filter(
      (t) => t._meta?.["anthropic/requiresUserInteraction"] === true,
    );

    expect(flagged.map((t) => t.name).sort()).toEqual([
      "rankheld_add_serp_keywords",
      "rankheld_fetch_paa",
      "rankheld_fetch_page_comparison_backlinks",
    ]);
    await client.close();
  });

  it("registers the analyze-seo-drop and weekly-performance-review prompts", () => {
    const server = buildUserMcpServer(record, "s1");
    const prompts = Object.keys(
      (server as unknown as { _registeredPrompts: Record<string, unknown> })
        ._registeredPrompts,
    );
    expect(prompts).toContain("analyze-seo-drop");
    expect(prompts).toContain("weekly-performance-review");
  });

  it("registers the project-context resource template", () => {
    const server = buildUserMcpServer(record, "s1");
    const resourceTemplates = Object.keys(
      (
        server as unknown as {
          _registeredResourceTemplates: Record<string, unknown>;
        }
      )._registeredResourceTemplates,
    );
    expect(resourceTemplates).toContain("project-context");
  });

  it("throws when the session record carries an admin principal", () => {
    expect(() =>
      buildUserMcpServer(
        {
          principal: { kind: "admin", subject: "admin" },
          ownerInstanceId: "A",
          createdAt: 0,
          lastSeenAt: 0,
        },
        "s1",
      ),
    ).toThrow();
  });
});
