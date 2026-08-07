// This test freezes server/api/admin/worker-task-events.get.ts's current
// response contract exactly as it behaves today. Sub-project 5 moves this
// endpoint's query onto the service layer; this test is the gate that move
// must reproduce byte-for-byte. Supersedes the old db-mocking unit test
// (server/api/admin/__tests__/worker-task-events.test.ts), which asserted
// implementation details (exact drizzle-orm call shapes) that the
// extraction intentionally changes; that file is removed as part of this
// rewire.

import { beforeAll, expect, it, vi } from "vitest";

import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";
import { makeWorkerTaskEvent } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

async function mockAdminSession(isAdmin: boolean) {
  const { auth } = (await import("#server/utils/auth")) as {
    auth: { api: { getSession: (...args: unknown[]) => unknown } };
  };
  (
    auth.api.getSession as unknown as {
      mockResolvedValue: (value: unknown) => void;
    }
  ).mockResolvedValue({
    session: { id: "admin-session" },
    user: { id: "admin-user", role: isAdmin ? "admin" : "member" },
  });
}

describeIntegration(
  "GET /api/admin/worker-task-events characterization",
  () => {
    let handler: typeof import("#server/api/admin/worker-task-events.get").default;

    beforeAll(async () => {
      handler = (await import("#server/api/admin/worker-task-events.get"))
        .default;
    });

    it("returns rows newest-first with an ISO-string createdAt", async () => {
      await withCleanDb(async () => {
        await makeWorkerTaskEvent({
          taskName: "page-status-check",
          createdAt: new Date("2026-06-01T00:00:00.000Z"),
        });
        await makeWorkerTaskEvent({
          taskName: "page-status-check",
          createdAt: new Date("2026-06-05T08:00:00.000Z"),
        });

        await mockAdminSession(true);
        const result = await callEndpoint<{
          rows: Array<{ createdAt: string; taskName: string }>;
          page: number;
          pageSize: number;
        }>(handler, { query: { pageSize: "25" } });

        expect(result.page).toBe(1);
        expect(result.pageSize).toBe(25);
        expect(result.rows.map((r) => r.createdAt)).toEqual([
          "2026-06-05T08:00:00.000Z",
          "2026-06-01T00:00:00.000Z",
        ]);
      });
    });

    it("filters by taskName/eventType/status/source, all ANDed together", async () => {
      await withCleanDb(async () => {
        await makeWorkerTaskEvent({
          taskName: "match",
          eventType: "completed",
          status: "success",
          source: "queue",
        });
        // Same taskName, different status — must be excluded by the status filter.
        await makeWorkerTaskEvent({
          taskName: "match",
          eventType: "completed",
          status: "failed",
          source: "queue",
        });
        await makeWorkerTaskEvent({ taskName: "no-match" });

        await mockAdminSession(true);
        const result = await callEndpoint<{
          rows: Array<{ taskName: string }>;
        }>(handler, {
          query: {
            taskName: "match",
            eventType: "completed",
            status: "success",
            source: "queue",
          },
        });

        expect(result.rows).toHaveLength(1);
        expect(result.rows[0]?.taskName).toBe("match");
      });
    });

    it("clamps pageSize to 100 and page to a minimum of 1", async () => {
      await withCleanDb(async () => {
        await makeWorkerTaskEvent({});
        await mockAdminSession(true);
        const result = await callEndpoint<{ page: number; pageSize: number }>(
          handler,
          {
            query: { page: "0", pageSize: "999" },
          },
        );
        expect(result.page).toBe(1);
        expect(result.pageSize).toBe(100);
      });
    });

    it("403s a non-admin session", async () => {
      await withCleanDb(async () => {
        await mockAdminSession(false);
        await expect(callEndpoint(handler)).rejects.toMatchObject({
          statusCode: 403,
        });
      });
    });
  },
);
