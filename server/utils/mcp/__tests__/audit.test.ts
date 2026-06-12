import { describe, expect, it, vi } from "vitest";

import { buildMcpToolInvocationAudit, recordMcpToolInvocation } from "../audit";

describe("MCP tool invocation audit", () => {
  it("stores input hashes and output summaries instead of raw payloads", () => {
    const audit = buildMcpToolInvocationAudit({
      userId: "user_1",
      clientId: "client_1",
      toolName: "rankheld_create_annotation",
      projectId: 7,
      requestId: "req_1",
      scopes: ["rankheld:annotation:write"],
      status: "ok",
      durationMs: 42,
      input: { note: "secret raw note", token: "do-not-store" },
      output: {
        annotation: { cuid: "ann_1" },
        longText: "x".repeat(500),
      },
    });

    expect(audit.inputHash).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(audit.outputSummary).toContain("annotation");
    expect(audit.outputSummary).not.toContain("do-not-store");
    expect(audit.outputSummary.length).toBeLessThanOrEqual(240);
  });

  it("persists audit rows through the provided repository", async () => {
    const repository = {
      insertToolInvocationAudit: vi.fn(async () => {}),
    };
    const audit = buildMcpToolInvocationAudit({
      userId: "user_1",
      clientId: "client_1",
      toolName: "rankheld_list_projects",
      requestId: "req_2",
      scopes: ["rankheld:project:read"],
      status: "ok",
      durationMs: 5,
      input: {},
      output: { projects: [] },
    });

    await recordMcpToolInvocation(audit, repository);

    expect(repository.insertToolInvocationAudit).toHaveBeenCalledWith(audit);
  });
});
