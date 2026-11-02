/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { describe, expect, it, vi } from "vitest";

const { repairMock } = vi.hoisted(() => ({
  repairMock: vi.fn(async () => [
    { taskId: "task-1", ok: true, serpKeywordId: 42, date: "2026-10-30" },
  ]),
}));
vi.mock("#server/services/serp/reprocess", () => ({
  repairGotoRankingsByProviderId: repairMock,
}));

import { adminRepairGotoRankingsDef } from "../dataforseo-repair-goto";

const ctx = {
  principal: { kind: "admin", subject: "admin" } as const,
  sessionId: "s",
  requestId: "r",
  secret: "x",
  nowMs: () => 0,
};

describe("admin_repair_goto_rankings", () => {
  it("is destructive", () => {
    expect(adminRepairGotoRankingsDef.destructive).toBe(true);
  });

  it("forwards taskIds and returns results", async () => {
    const out = (await adminRepairGotoRankingsDef.run({
      input: { taskIds: ["task-1"] },
      ctx,
    })) as { results: unknown[] };

    expect(repairMock).toHaveBeenCalledWith(["task-1"]);
    expect(out.results).toEqual([
      { taskId: "task-1", ok: true, serpKeywordId: 42, date: "2026-10-30" },
    ]);
  });

  it("rejects more than 50 ids and an empty list at the schema level", () => {
    const schema = adminRepairGotoRankingsDef.inputSchema;
    const tooMany = Array.from({ length: 51 }, (_, i) => `task-${i}`);
    expect(schema.safeParse({ taskIds: tooMany }).success).toBe(false);
    expect(schema.safeParse({ taskIds: [] }).success).toBe(false);
  });
});
