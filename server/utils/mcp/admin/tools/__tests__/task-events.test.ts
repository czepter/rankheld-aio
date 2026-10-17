/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { describe, expect, it, vi } from "vitest";

// Query moved behind server/repositories/worker-task-event.repo.ts
// (sub-project 5, workers-onto-service-layer) — mock listPaged rather than
// #server/db; the same repository already backs
// server/services/admin/worker-task-events.ts, so its filter/order/
// pagination contract is covered by that service's own tests plus
// server/utils/mcp/admin/tools/__tests__/task-events.characterization.itest.ts.
vi.mock("#server/repositories/worker-task-event.repo", () => ({
  listPaged: vi.fn(),
}));

import { adminQueryTaskEventsDef } from "../task-events";

const ctx = {
  principal: { kind: "admin", subject: "admin" } as const,
  sessionId: "s",
  requestId: "r",
  secret: "x",
  nowMs: () => 0,
};

describe("admin_query_task_events", () => {
  it("returns paginated rows filtered by taskName", async () => {
    const { listPaged } =
      (await import("#server/repositories/worker-task-event.repo")) as unknown as {
        listPaged: ReturnType<typeof vi.fn>;
      };
    const rows = [
      {
        id: 1,
        taskName: "daily-serp-tracking",
        eventType: "scheduled",
        status: "success",
        errorMessage: null,
        createdAt: new Date("2026-07-24T00:00:00Z"),
      },
    ];
    listPaged.mockResolvedValue(rows);

    const out = (await adminQueryTaskEventsDef.run({
      input: { taskName: "daily-serp-tracking", page: 1, pageSize: 50 },
      ctx,
    })) as { events: unknown[] };
    expect(out.events).toHaveLength(1);
    expect(listPaged).toHaveBeenCalledWith(
      {
        taskName: "daily-serp-tracking",
        eventType: undefined,
        status: undefined,
        source: undefined,
      },
      1,
      50,
    );
  });

  it("forwards the measurement diagnostics filters, leaving `status` the job outcome", async () => {
    const { listPaged } =
      (await import("#server/repositories/worker-task-event.repo")) as unknown as {
        listPaged: ReturnType<typeof vi.fn>;
      };
    listPaged.mockResolvedValue([]);

    await adminQueryTaskEventsDef.run({
      input: {
        taskName: "serp-fetch",
        status: "failure",
        measurementStatus: "partial",
        errorCode: "timeout",
        page: 1,
        pageSize: 50,
      },
      ctx,
    });

    expect(listPaged).toHaveBeenLastCalledWith(
      expect.objectContaining({
        taskName: "serp-fetch",
        status: "failure",
        measurementStatus: "partial",
        errorCode: "timeout",
      }),
      1,
      50,
    );
  });

  it("rejects an unknown measurement status or error code", () => {
    expect(
      adminQueryTaskEventsDef.inputSchema.safeParse({
        measurementStatus: "nope",
      }).success,
    ).toBe(false);
    expect(
      adminQueryTaskEventsDef.inputSchema.safeParse({ errorCode: "nope" })
        .success,
    ).toBe(false);
  });

  it("is read-only", () => {
    expect(adminQueryTaskEventsDef.destructive).toBe(false);
  });
});
