import { describe, expect, it } from "vitest";
import { wrapTool } from "#server/utils/mcp/sdk/tool-wrapper";
import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";
import type { AdminMcpAuditRepository } from "#server/utils/mcp/admin/audit";
import { RANKHELD_USER_TOOL_DEFS } from "../tool-defs";

const stubAudit: AdminMcpAuditRepository = {
  insert: async () => {},
};

function ctx(scopes: string[]): ToolRunContext {
  return {
    principal: { kind: "user", userId: "u1", clientId: "c1", scopes },
    sessionId: "s1",
    requestId: "r1",
    secret: "test-secret-at-least-32-characters-long",
    nowMs: () => 0,
  };
}

describe("wrapTool confirm-gate for rankheld_create_annotation", () => {
  const def = RANKHELD_USER_TOOL_DEFS.find(
    (d) => d.name === "rankheld_create_annotation",
  )!;

  const validInput = {
    project_cuid: "p",
    date: "2026-01-01",
    note: "n",
    kind: "measure",
    keywords: [],
    pages: [],
  };

  it("returns a requiresConfirmation dry-run envelope when called through wrapTool without a confirmToken", async () => {
    const wrapped = wrapTool(def, { audit: stubAudit });
    const result = await wrapped(
      validInput,
      ctx(["rankheld:annotation:write"]),
    );

    expect(
      (result.structuredContent as { requiresConfirmation?: boolean })
        ?.requiresConfirmation,
    ).toBe(true);
  });

  it("retains confirmToken on the parsed input schema (does not get stripped by z.object)", () => {
    const parsed = def.inputSchema.safeParse({
      ...validInput,
      confirmToken: "x",
    });
    expect(parsed.success).toBe(true);
    expect((parsed.data as { confirmToken?: string }).confirmToken).toBe("x");
  });
});
