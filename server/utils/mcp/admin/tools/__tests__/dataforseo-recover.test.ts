/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { describe, expect, it, vi } from "vitest";

// `#server/services/serp/import` is imported at module top level by
// `../dataforseo-recover` (unlike queues.ts, which lazy-imports its
// dependency), so the mock factory runs during that eager import. Plain
// `const recoverMock = vi.fn(...)` would still be in its temporal dead zone
// at that point (vi.mock is hoisted above it), so it must be defined via
// `vi.hoisted` instead.
const { recoverMock } = vi.hoisted(() => ({
  recoverMock: vi.fn(async () => [
    { taskId: "task-1", ok: true, serpKeywordId: 42 },
  ]),
}));
vi.mock("#server/services/serp/import", () => ({
  recoverSerpTasksByProviderId: recoverMock,
}));

import { adminRecoverSerpTasksDef } from "../dataforseo-recover";

const ctx = {
  principal: { kind: "admin", subject: "admin" } as const,
  sessionId: "s",
  requestId: "r",
  secret: "x",
  nowMs: () => 0,
};

describe("admin_recover_serp_tasks", () => {
  it("is destructive", () => {
    expect(adminRecoverSerpTasksDef.destructive).toBe(true);
  });

  it("forwards taskIds and returns results", async () => {
    const out = (await adminRecoverSerpTasksDef.run({
      input: { taskIds: ["task-1"] },
      ctx,
    })) as { results: unknown[] };

    expect(recoverMock).toHaveBeenCalledWith(["task-1"]);
    expect(out.results).toEqual([
      { taskId: "task-1", ok: true, serpKeywordId: 42 },
    ]);
  });

  it("rejects more than 50 ids at the schema level", () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => `task-${i}`);
    const parsed = adminRecoverSerpTasksDef.inputSchema.safeParse({
      taskIds: tooMany,
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects an empty taskIds array at the schema level", () => {
    const parsed = adminRecoverSerpTasksDef.inputSchema.safeParse({
      taskIds: [],
    });
    expect(parsed.success).toBe(false);
  });
});
