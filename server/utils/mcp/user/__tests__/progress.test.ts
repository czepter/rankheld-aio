import { describe, expect, it, vi } from "vitest";

import { rankheldAnalyzePerformanceDef } from "../tools/performance";
import type { ToolRunContext } from "#server/utils/mcp/sdk/tool-wrapper";

vi.mock("#server/utils/mcp/tools/handlers", () => ({
  createRankheldMcpToolHandlers: () => ({
    rankheld_analyze_performance: vi.fn().mockResolvedValue({ ok: true }),
  }),
}));

describe("rankheld_analyze_performance progress notifications", () => {
  it("emits progress before and after the handler call when sendProgress is present", async () => {
    const sendProgress = vi.fn().mockResolvedValue(undefined);
    const ctx: ToolRunContext = {
      principal: {
        kind: "user",
        userId: "u1",
        clientId: "c1",
        scopes: ["rankheld:analysis:read"],
      },
      sessionId: "s1",
      requestId: "r1",
      secret: "x",
      nowMs: () => 0,
      sendProgress,
    };

    await rankheldAnalyzePerformanceDef.run({
      input: {
        project_cuid: "p1",
        date_range: { from: "2026-01-01", to: "2026-02-01" },
        focus: "mixed",
      },
      ctx,
    });

    expect(sendProgress).toHaveBeenCalledTimes(2);
    expect(sendProgress).toHaveBeenNthCalledWith(1, {
      progress: 0,
      total: 1,
      message: expect.any(String),
    });
    expect(sendProgress).toHaveBeenNthCalledWith(2, {
      progress: 1,
      total: 1,
      message: expect.any(String),
    });
  });

  it("does not throw when sendProgress is absent", async () => {
    const ctx: ToolRunContext = {
      principal: {
        kind: "user",
        userId: "u1",
        clientId: "c1",
        scopes: ["rankheld:analysis:read"],
      },
      sessionId: "s1",
      requestId: "r1",
      secret: "x",
      nowMs: () => 0,
    };

    await expect(
      rankheldAnalyzePerformanceDef.run({
        input: {
          project_cuid: "p1",
          date_range: { from: "2026-01-01", to: "2026-02-01" },
          focus: "mixed",
        },
        ctx,
      }),
    ).resolves.toEqual({ ok: true });
  });
});
