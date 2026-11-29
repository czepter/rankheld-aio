import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ select: vi.fn() }));

vi.mock("#server/db", () => ({ db: { select: mocks.select } }));

const { existsByProviderTaskId, listExistingProviderTaskIds } =
  await import("../serp-task-log.repo");

function selectChain(result: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.limit = vi.fn(() => Promise.resolve(result));
  chain.then = (resolve: (value: unknown[]) => unknown) => resolve(result);
  return chain;
}

describe("serp_task_log provenance lookups", () => {
  beforeEach(() => vi.clearAllMocks());

  it("says whether a provider task id has a row", async () => {
    mocks.select.mockReturnValueOnce(selectChain([{ providerTaskId: "a" }]));
    await expect(existsByProviderTaskId("a")).resolves.toBe(true);

    mocks.select.mockReturnValueOnce(selectChain([]));
    await expect(existsByProviderTaskId("b")).resolves.toBe(false);
  });

  it("returns the ids that have a row", async () => {
    mocks.select.mockReturnValueOnce(selectChain([{ providerTaskId: "a" }]));

    await expect(listExistingProviderTaskIds(["a", "b"])).resolves.toEqual(
      new Set(["a"]),
    );
  });

  it("runs no query for an empty id list", async () => {
    await expect(listExistingProviderTaskIds([])).resolves.toEqual(new Set());
    expect(mocks.select).not.toHaveBeenCalled();
  });
});
