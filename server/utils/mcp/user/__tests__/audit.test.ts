import { describe, expect, it, vi } from "vitest";
import { createUserMcpAuditRepository } from "../audit";
import { recordMcpToolInvocation } from "#server/utils/mcp/audit";

vi.mock("#server/utils/mcp/audit", async (orig) => {
  const actual = await orig<typeof import("#server/utils/mcp/audit")>();
  return {
    ...actual,
    recordMcpToolInvocation: vi.fn().mockResolvedValue(undefined),
  };
});

describe("createUserMcpAuditRepository", () => {
  it("records a user tool invocation with the bound principal", async () => {
    const repo = createUserMcpAuditRepository({
      kind: "user",
      userId: "u1",
      clientId: "c1",
      scopes: ["rankheld:project:read"],
    });
    await repo.insert({
      sessionId: "s1",
      toolName: "rankheld_list_projects",
      requestId: "r1",
      input: { limit: 5 },
      output: { items: [] },
      status: "ok",
      wasConfirmed: false,
      durationMs: 3,
    });
    expect(recordMcpToolInvocation).toHaveBeenCalledOnce();
    const [audit] = (recordMcpToolInvocation as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(audit.userId).toBe("u1");
    expect(audit.toolName).toBe("rankheld_list_projects");
    expect(audit.status).toBe("ok");
  });
});
