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
    expect(jobOptions).toMatchObject({ attempts: 2, removeOnComplete: true });
    expect(result).toEqual(
      expect.objectContaining({ queued: true, jobId: expect.any(String) }),
    );
  });
});
