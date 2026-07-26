import { describe, expect, it, vi } from "vitest";
import {
  RANKHELD_USER_TOOL_DEFS,
  requireUserScope,
  userAuthFromCtx,
} from "../tool-defs";
import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";

function ctx(scopes: string[]): ToolRunContext {
  return {
    principal: { kind: "user", userId: "u1", clientId: "c1", scopes },
    sessionId: "s1",
    requestId: "r1",
    secret: "x",
    nowMs: () => 0,
  };
}

describe("RANKHELD_USER_TOOL_DEFS", () => {
  it("defines all 10 tools; reads non-destructive, writes destructive", () => {
    expect(RANKHELD_USER_TOOL_DEFS).toHaveLength(10);
    const byName = Object.fromEntries(
      RANKHELD_USER_TOOL_DEFS.map((d) => [d.name, d]),
    );
    expect(byName.rankheld_list_projects.destructive).toBe(false);
    expect(byName.rankheld_create_annotation.destructive).toBe(true);
  });

  it("requireUserScope throws when the scope is absent", () => {
    expect(() =>
      requireUserScope(
        ctx(["rankheld:project:read"]),
        "rankheld:annotation:write",
      ),
    ).toThrow();
    expect(() =>
      requireUserScope(
        ctx(["rankheld:annotation:write"]),
        "rankheld:annotation:write",
      ),
    ).not.toThrow();
  });

  it("run() enforces scope before calling the handler", async () => {
    const def = RANKHELD_USER_TOOL_DEFS.find(
      (d) => d.name === "rankheld_create_annotation",
    )!;
    await expect(
      def.run({
        input: {
          project_cuid: "p",
          date: "2026-01-01",
          note: "n",
          kind: "measure",
          keywords: [],
          pages: [],
        },
        ctx: ctx(["rankheld:project:read"]),
      }),
    ).rejects.toThrow();
  });

  it("userAuthFromCtx maps a user principal to McpRequestAuth", () => {
    const auth = userAuthFromCtx(ctx(["rankheld:project:read"]));
    expect(auth.userId).toBe("u1");
    expect(auth.clientId).toBe("c1");
    expect(auth.scopes).toContain("rankheld:project:read");
  });
});
