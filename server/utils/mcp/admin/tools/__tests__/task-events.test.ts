/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { describe, expect, it, vi } from "vitest";

const rows = [
  { id: 1, taskName: "daily-serp-tracking", eventType: "scheduled", status: "success", errorMessage: null, createdAt: new Date("2026-07-24T00:00:00Z") },
];
const limit = vi.fn().mockReturnValue({ offset: vi.fn().mockResolvedValue(rows) });
const orderBy = vi.fn().mockReturnValue({ limit });
const where = vi.fn().mockReturnValue({ orderBy });
const from = vi.fn().mockReturnValue({ where });
vi.mock("#server/db", () => ({
  db: { select: () => ({ from }) },
  schema: { workerTaskEvents: { taskName: "taskName", eventType: "eventType", status: "status", source: "source", createdAt: "createdAt" } },
}));

import { adminQueryTaskEventsDef } from "../task-events";

const ctx = { principal: { kind: "admin", subject: "admin" } as const, sessionId: "s", requestId: "r", secret: "x", nowMs: () => 0 };

describe("admin_query_task_events", () => {
  it("returns paginated rows filtered by taskName", async () => {
    const out = (await adminQueryTaskEventsDef.run({
      input: { taskName: "daily-serp-tracking", page: 1, pageSize: 50 },
      ctx,
    })) as { events: unknown[] };
    expect(out.events).toHaveLength(1);
    expect(where).toHaveBeenCalled();
  });

  it("is read-only", () => {
    expect(adminQueryTaskEventsDef.destructive).toBe(false);
  });
});
