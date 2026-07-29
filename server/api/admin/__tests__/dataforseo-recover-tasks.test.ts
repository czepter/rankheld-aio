import { beforeEach, describe, expect, it, vi } from "vitest";

const requireAdminMock = vi.fn(async () => undefined);
const recoverMock = vi.fn(async () => [
  { taskId: "task-1", ok: true, serpKeywordId: 42 },
]);

vi.mock("~~/server/utils/require-admin", () => ({
  requireAdmin: requireAdminMock,
}));

vi.mock("~~/server/services/serp/import", () => ({
  recoverSerpTasksByProviderId: recoverMock,
}));

describe("POST /api/admin/dataforseo/recover-tasks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
    vi.stubGlobal("readBody", async (event: { body: unknown }) => event.body);
    vi.stubGlobal(
      "createError",
      (options: unknown) => new Error(JSON.stringify(options)),
    );
  });

  it("requires admin, forwards taskIds, and returns the per-id results", async () => {
    const handler = (await import("../dataforseo/recover-tasks.post")).default;

    const result = await handler({
      body: { taskIds: ["task-1"] },
    } as never);

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
    expect(recoverMock).toHaveBeenCalledWith(["task-1"]);
    expect(result).toEqual({
      results: [{ taskId: "task-1", ok: true, serpKeywordId: 42 }],
    });
  });

  it("rejects an empty taskIds array with a 400", async () => {
    const handler = (await import("../dataforseo/recover-tasks.post")).default;

    await expect(
      handler({ body: { taskIds: [] } } as never),
    ).rejects.toThrow();
    expect(recoverMock).not.toHaveBeenCalled();
  });

  it("trims whitespace-only entries before forwarding taskIds", async () => {
    const handler = (await import("../dataforseo/recover-tasks.post")).default;

    await handler({
      body: { taskIds: ["  ", "task-1"] },
    } as never);

    expect(recoverMock).toHaveBeenCalledWith(["task-1"]);
  });

  it("rejects an all-whitespace taskIds array with a 400", async () => {
    const handler = (await import("../dataforseo/recover-tasks.post")).default;

    await expect(
      handler({ body: { taskIds: ["   "] } } as never),
    ).rejects.toThrow();
    expect(recoverMock).not.toHaveBeenCalled();
  });
});
