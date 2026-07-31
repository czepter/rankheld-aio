import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdminMock = vi.fn(async () => undefined);
const addMock = vi.fn(async () => undefined);

vi.mock("~~/server/utils/require-admin", () => ({
  requireAdmin: requireAdminMock,
}));

vi.mock("~~/server/workers/queues", () => ({
  queues: { serpReconcile: { add: addMock } },
}));

describe("POST /api/admin/dataforseo/reconcile", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
  });

  it("requires admin and queues a manual reconcile job", async () => {
    const handler = (await import("../dataforseo/reconcile.post")).default;

    const result = await handler({} as never);

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
    expect(addMock).toHaveBeenCalledTimes(1);
    const [, jobData, jobOptions] = addMock.mock.calls[0]!;
    expect(jobData).toEqual({ triggeredBy: "admin-manual" });
    // RE-RECORDED: the route no longer restates retry/retention. Those are
    // the serp-reconcile queue's defaultJobOptions now
    // (server/workers/queues.ts), asserted in server/workers/queues.test.ts.
    expect(jobOptions).toBeUndefined();
    expect(result).toEqual(
      expect.objectContaining({ queued: true, jobId: expect.any(String) }),
    );
  });
});
