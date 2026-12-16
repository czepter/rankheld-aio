import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  fetchPaaLookup: vi.fn(async () => ({ status: "ok" })),
}));
vi.mock("#server/services/serp/paa-live", () => ({
  fetchPaaLookup: mocks.fetchPaaLookup,
}));

const { createRankheldMcpToolHandlers } = await import("../handlers");
const { rankheldAddSerpKeywords } = await import("../serp-keywords");

describe("max_cost_usd on paid MCP tools", () => {
  it("passes max_cost_usd on to the PAA lookup", async () => {
    const handlers = createRankheldMcpToolHandlers();
    await handlers.rankheld_fetch_paa({
      input: { project_cuid: "p1", keyword: "k", max_cost_usd: 0.01 },
      auth: { userId: "u1" } as never,
    });
    expect(mocks.fetchPaaLookup).toHaveBeenCalledWith(
      expect.objectContaining({ maxCostUsd: 0.01 }),
    );
  });

  it("passes max_cost_usd on when keywords are added", async () => {
    const addSerpKeywordsForUser = vi.fn(async () => ({
      status: "unknown_location_code" as const,
      locationCode: 1,
    }));
    await rankheldAddSerpKeywords(
      { project_cuid: "p1", keywords: ["k"], max_cost_usd: 0.5 },
      { userId: "u1" } as never,
      { addSerpKeywordsForUser, afterTrackedKeywordsAdded: vi.fn() },
    );
    expect(addSerpKeywordsForUser).toHaveBeenCalledWith(
      expect.objectContaining({ maxCostUsd: 0.5 }),
    );
  });
});
