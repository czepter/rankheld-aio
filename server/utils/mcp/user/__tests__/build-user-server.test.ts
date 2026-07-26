import { describe, expect, it, vi, beforeEach } from "vitest";

beforeEach(() => {
  vi.stubGlobal("useRuntimeConfig", () => ({
    betterAuthSecret: "test-secret",
    public: { betterAuthUrl: "http://localhost:3000" },
  }));
});

import { buildUserMcpServer } from "../build-user-server";
import type { McpSessionRecord } from "#server/utils/mcp/sdk/session-manager";

const record: McpSessionRecord = {
  principal: { kind: "user", userId: "u1", clientId: "c1", scopes: ["rankheld:project:read"] },
  ownerInstanceId: "A", createdAt: 0, lastSeenAt: 0,
};

describe("buildUserMcpServer", () => {
  it("registers the 10 user tools on a rankheld-named server", () => {
    const server = buildUserMcpServer(record, "s1");
    const names = Object.keys((server as unknown as { _registeredTools: Record<string, unknown> })._registeredTools);
    expect(names).toContain("rankheld_list_projects");
    expect(names).toHaveLength(10);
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
