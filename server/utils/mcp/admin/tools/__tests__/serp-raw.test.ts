/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { describe, expect, it, vi } from "vitest";

vi.mock("#server/services/admin/mcp-serp-raw", () => ({
  getRawSerpRankingForMcp: vi.fn(),
}));

import { adminGetRawSerpRankingDef } from "../serp-raw";
import { getRawSerpRankingForMcp } from "#server/services/admin/mcp-serp-raw";

const ctx = {
  principal: { kind: "admin", subject: "admin" } as const,
  sessionId: "s",
  requestId: "r",
  secret: "x",
  nowMs: () => 0,
};

describe("admin_get_raw_serp_ranking", () => {
  it("forwards a standalone serp_keyword_id lookup", async () => {
    vi.mocked(getRawSerpRankingForMcp).mockResolvedValue({
      status: "found",
      rows: [],
    });

    await adminGetRawSerpRankingDef.run({
      input: { serp_keyword_id: 42, limit: 3 },
      ctx,
    });

    expect(getRawSerpRankingForMcp).toHaveBeenCalledWith({
      serpKeywordId: 42,
      projectCuid: undefined,
      keyword: undefined,
      device: undefined,
      limit: 3,
    });
  });

  it("forwards a project + keyword scoped lookup", async () => {
    vi.mocked(getRawSerpRankingForMcp).mockResolvedValue({
      status: "not_found",
    });

    await adminGetRawSerpRankingDef.run({
      input: {
        project_cuid: "p1",
        keyword: "hochzeitsfotograf jena",
        device: "desktop",
        limit: 5,
      },
      ctx,
    });

    expect(getRawSerpRankingForMcp).toHaveBeenCalledWith({
      serpKeywordId: undefined,
      projectCuid: "p1",
      keyword: "hochzeitsfotograf jena",
      device: "desktop",
      limit: 5,
    });
  });

  it("is read-only", () => {
    expect(adminGetRawSerpRankingDef.destructive).toBe(false);
  });
});
