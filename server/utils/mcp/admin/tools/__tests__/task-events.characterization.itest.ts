// Freezes server/utils/mcp/admin/tools/task-events.ts's
// adminQueryTaskEventsDef current behavior exactly (query filters, newest-
// first ordering, pagination). Sub-project 5 routes it through the
// existing server/repositories/worker-task-event.repo.ts (already used by
// server/api/admin/worker-task-events.get.ts's service — same table, same
// listPaged shape); this test is the gate that move must reproduce
// byte-for-byte.

import { beforeAll, expect, it } from "vitest";

import { makeWorkerTaskEvent } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const ctx = {
  principal: { kind: "admin", subject: "admin" } as const,
  sessionId: "s",
  requestId: "r",
  secret: "x",
  nowMs: () => 0,
};

describeIntegration("admin_query_task_events characterization", () => {
  let adminQueryTaskEventsDef: typeof import("#server/utils/mcp/admin/tools/task-events").adminQueryTaskEventsDef;

  beforeAll(async () => {
    ({ adminQueryTaskEventsDef } =
      await import("#server/utils/mcp/admin/tools/task-events"));
  });

  it("is read-only", () => {
    expect(adminQueryTaskEventsDef.destructive).toBe(false);
  });

  it("returns rows newest-first, filtered by taskName", async () => {
    await withCleanDb(async () => {
      await makeWorkerTaskEvent({
        taskName: "daily-serp-tracking",
        createdAt: new Date("2026-07-24T00:00:00Z"),
      });
      await makeWorkerTaskEvent({
        taskName: "daily-serp-tracking",
        createdAt: new Date("2026-07-25T00:00:00Z"),
      });
      await makeWorkerTaskEvent({
        taskName: "other-task",
        createdAt: new Date("2026-07-26T00:00:00Z"),
      });

      const out = (await adminQueryTaskEventsDef.run({
        input: { taskName: "daily-serp-tracking", page: 1, pageSize: 50 },
        ctx,
      })) as { events: Array<{ taskName: string; createdAt: Date }> };

      expect(out.events).toHaveLength(2);
      expect(out.events[0]!.createdAt.toISOString()).toBe(
        "2026-07-25T00:00:00.000Z",
      );
      expect(out.events[1]!.createdAt.toISOString()).toBe(
        "2026-07-24T00:00:00.000Z",
      );
    });
  });

  it("filters by eventType/status/source and paginates", async () => {
    await withCleanDb(async () => {
      for (let i = 0; i < 3; i++) {
        await makeWorkerTaskEvent({
          taskName: `task-${i}`,
          eventType: "scheduled",
          status: "success",
          source: "queue",
          createdAt: new Date(2026, 6, 20 + i),
        });
      }
      await makeWorkerTaskEvent({
        taskName: "task-other",
        eventType: "manual",
        status: "failed",
        source: "cron",
        createdAt: new Date(2026, 6, 24),
      });

      const filtered = (await adminQueryTaskEventsDef.run({
        input: {
          eventType: "scheduled",
          status: "success",
          source: "queue",
          page: 1,
          pageSize: 50,
        },
        ctx,
      })) as { events: unknown[] };
      expect(filtered.events).toHaveLength(3);

      const page1 = (await adminQueryTaskEventsDef.run({
        input: { page: 1, pageSize: 2 },
        ctx,
      })) as { events: unknown[] };
      expect(page1.events).toHaveLength(2);

      const page2 = (await adminQueryTaskEventsDef.run({
        input: { page: 2, pageSize: 2 },
        ctx,
      })) as { events: unknown[] };
      expect(page2.events).toHaveLength(2);
    });
  });
});
