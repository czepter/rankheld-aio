import { describe, expect, it, vi } from "vitest";

import { rankheldAnalyzePerformance } from "../performance";

const auth = {
  userId: "user_1",
  clientId: "client_1",
  scopes: ["rankheld:analysis:read" as const],
  resource: "https://rankheld.example.com/api/mcp",
  tokenId: "token_1",
};

describe("MCP performance analysis tool", () => {
  it("clamps requested date ranges and preserves response shape", async () => {
    const repo = {
      analyzePerformanceForUser: vi.fn(async () => ({
        winners: [],
        losers: [],
        warnings: [],
      })),
    };

    const result = await rankheldAnalyzePerformance(
      {
        project_cuid: "project_1",
        date_range: { from: "2026-01-01", to: "2026-06-01" },
        focus: "mixed",
      },
      auth,
      repo,
    );

    expect(repo.analyzePerformanceForUser).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user_1",
        projectCuid: "project_1",
        from: "2026-03-04",
        to: "2026-06-01",
      }),
    );
    expect(result).toMatchObject({
      dateRange: { from: "2026-03-04", to: "2026-06-01", capped: true },
      winners: [],
      losers: [],
    });
  });
});
