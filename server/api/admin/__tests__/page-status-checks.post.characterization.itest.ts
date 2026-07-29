// This test freezes server/api/admin/page-status-checks.post.ts's current
// response contract exactly as it behaves today. Sub-project 5 moves this
// endpoint's queries onto the service layer; this snapshot is the gate that
// move must reproduce byte-for-byte.
//
// #server/workers/queues and #server/services/observability/worker-task-audit are mocked to
// avoid a real BullMQ/Redis enqueue and audit write as a side effect of
// running this suite — only the enqueued page count is asserted.

import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { callEndpoint, installNitroGlobals } from "#server/test/endpoint";
import { makePage, makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

installNitroGlobals();

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: vi.fn() } },
}));

const pageStatusCheckAdd = vi.fn().mockResolvedValue(undefined);
vi.mock("#server/workers/queues", () => ({
  queues: { pageStatusCheck: { add: pageStatusCheckAdd } },
}));

const recordWorkerTaskEvent = vi.fn().mockResolvedValue(undefined);
vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent,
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
  "POST /api/admin/page-status-checks characterization",
  () => {
    let handler: typeof import("#server/api/admin/page-status-checks.post").default;

    beforeAll(async () => {
      handler = (await import("#server/api/admin/page-status-checks.post"))
        .default;
    });

    beforeEach(() => {
      pageStatusCheckAdd.mockClear();
      recordWorkerTaskEvent.mockClear();
    });

    it("without a projectCuid, enqueues every page across every project", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "psc-owner" });
        const projectA = await makeProject({ userId: owner.id, cuid: "psc-a" });
        const projectB = await makeProject({ userId: owner.id, cuid: "psc-b" });
        await makePage({
          projectId: projectA.id,
          url: "https://a.example.com/1",
        });
        await makePage({
          projectId: projectA.id,
          url: "https://a.example.com/2",
        });
        await makePage({
          projectId: projectB.id,
          url: "https://b.example.com/1",
        });

        await mockAdminSession(true);
        const result = await callEndpoint<{
          queuedPages: number;
          projectCuid: string | null;
        }>(handler, { method: "POST", body: {} });

        expect(result).toEqual({ queuedPages: 3, projectCuid: null });
        expect(pageStatusCheckAdd).toHaveBeenCalledTimes(3);
      });
    });

    it("with a projectCuid, scopes to only that project's pages", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser({ id: "psc-owner-2" });
        const projectA = await makeProject({
          userId: owner.id,
          cuid: "psc-a2",
        });
        const projectB = await makeProject({
          userId: owner.id,
          cuid: "psc-b2",
        });
        await makePage({
          projectId: projectA.id,
          url: "https://a2.example.com/1",
        });
        // Different project — must be excluded, proving the cuid scoping runs.
        await makePage({
          projectId: projectB.id,
          url: "https://b2.example.com/1",
        });

        await mockAdminSession(true);
        const result = await callEndpoint<{
          queuedPages: number;
          projectCuid: string | null;
        }>(handler, { method: "POST", body: { projectCuid: "psc-a2" } });

        expect(result).toEqual({ queuedPages: 1, projectCuid: "psc-a2" });
        expect(pageStatusCheckAdd).toHaveBeenCalledTimes(1);
      });
    });

    it("403s a non-admin session before touching the database", async () => {
      await withCleanDb(async () => {
        await mockAdminSession(false);
        await expect(
          callEndpoint(handler, { method: "POST", body: {} }),
        ).rejects.toMatchObject({ statusCode: 403 });
        expect(pageStatusCheckAdd).not.toHaveBeenCalled();
      });
    });
  },
);
