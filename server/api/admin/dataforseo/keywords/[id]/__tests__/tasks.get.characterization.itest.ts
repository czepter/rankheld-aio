// This test freezes server/api/admin/dataforseo/keywords/[id]/tasks.get.ts's
// current response contract exactly as it behaves today. Sub-project 5 moves
// this endpoint's query onto the service layer; this test is the gate that
// move must reproduce byte-for-byte. Supersedes the old db-mocking unit test
// (server/api/admin/__tests__/dataforseo-keywords-tasks.test.ts), which
// asserted implementation details (exact drizzle-orm call shapes) that the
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
  "GET /api/admin/dataforseo/keywords/:id/tasks characterization",
  () => {
    let handler: typeof import("#server/api/admin/dataforseo/keywords/[id]/tasks.get").default;

    beforeAll(async () => {
      handler = (
        await import("#server/api/admin/dataforseo/keywords/[id]/tasks.get")
      ).default;
    });

    it("returns the summary-derived shape, newest first, scoped to the given serpKeywordId", async () => {
      await withCleanDb(async () => {
        await makeWorkerTaskEvent({
          status: "success",
          summary: {
            serpKeywordId: 42,
            cost: 0.0015,
            resultCount: 10,
            providerTaskId: "abc-123",
          },
          createdAt: new Date("2026-06-05T08:00:00.000Z"),
        });
        // Different serpKeywordId — must not appear in the result.
        await makeWorkerTaskEvent({
          status: "success",
          summary: {
            serpKeywordId: 99,
            cost: 1,
            resultCount: 1,
            providerTaskId: "zzz",
          },
          createdAt: new Date("2026-06-06T08:00:00.000Z"),
        });
        await makeWorkerTaskEvent({
          status: "failed",
          summary: {
            serpKeywordId: 42,
            cost: null,
            resultCount: null,
            providerTaskId: null,
          },
          createdAt: new Date("2026-06-01T00:00:00.000Z"),
        });

        await mockAdminSession(true);
        const result = await callEndpoint<{
          rows: Array<Record<string, unknown>>;
          page: number;
          pageSize: number;
        }>(handler, { params: { id: "42" }, query: { pageSize: "25" } });

        expect(result.page).toBe(1);
        expect(result.pageSize).toBe(25);
        expect(result.rows).toHaveLength(2);
        expect(result.rows[0]).toMatchObject({
          createdAt: "2026-06-05T08:00:00.000Z",
          status: "success",
          cost: 0.0015,
          resultCount: 10,
          providerTaskId: "abc-123",
        });
        expect(result.rows[1]).toMatchObject({
          createdAt: "2026-06-01T00:00:00.000Z",
          status: "failed",
          cost: null,
          resultCount: null,
          providerTaskId: null,
        });
      });
    });

    it("400s on a non-numeric id", async () => {
      await withCleanDb(async () => {
        await mockAdminSession(true);
        await expect(
          callEndpoint(handler, { params: { id: "not-a-number" } }),
        ).rejects.toMatchObject({ statusCode: 400 });
      });
    });

    it("403s a non-admin session", async () => {
      await withCleanDb(async () => {
        await mockAdminSession(false);
        await expect(
          callEndpoint(handler, { params: { id: "42" } }),
        ).rejects.toMatchObject({ statusCode: 403 });
      });
    });
  },
);
