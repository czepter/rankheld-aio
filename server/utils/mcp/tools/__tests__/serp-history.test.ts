import { describe, expect, it, vi } from "vitest";

import { rankheldGetSerpKeywordHistory } from "../serp-history";

const auth = {
  userId: "user_1",
  clientId: "client_1",
  scopes: ["rankheld:analysis:read" as const],
  resource: "https://rankheld.example.com/api/mcp",
  tokenId: "token_1",
};

describe("MCP SERP keyword history tool", () => {
  it("clamps requested date ranges and forwards the keyword lookup fields", async () => {
    const repo = {
      getSerpKeywordHistoryForUser: vi.fn(async () => ({
        status: "found" as const,
        detail: { position: 4 } as never,
      })),
    };

    const result = await rankheldGetSerpKeywordHistory(
      {
        project_cuid: "project_1",
        keyword: "laufschuhe herren",
        device: "mobile",
        date_range: { from: "2026-01-01", to: "2026-06-01" },
      },
      auth,
      repo,
    );

    expect(repo.getSerpKeywordHistoryForUser).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user_1",
        projectCuid: "project_1",
        keyword: "laufschuhe herren",
        device: "mobile",
        from: "2026-03-04",
        to: "2026-06-01",
      }),
    );
    expect(result).toMatchObject({
      dateRange: { from: "2026-03-04", to: "2026-06-01", capped: true },
      status: "found",
    });
  });

  it("passes through an ambiguous lookup result untouched", async () => {
    const candidates = [
      {
        trackedKeywordCuid: "tk_1",
        serpKeywordId: 1,
        device: "desktop" as const,
        locationCode: 2276,
        languageCode: "de",
      },
    ];
    const repo = {
      getSerpKeywordHistoryForUser: vi.fn(async () => ({
        status: "ambiguous" as const,
        candidates,
      })),
    };

    const result = await rankheldGetSerpKeywordHistory(
      {
        project_cuid: "project_1",
        keyword: "laufschuhe",
        date_range: { from: "2026-01-01", to: "2026-01-02" },
      },
      auth,
      repo,
    );

    expect(result).toMatchObject({ status: "ambiguous", candidates });
  });
});
