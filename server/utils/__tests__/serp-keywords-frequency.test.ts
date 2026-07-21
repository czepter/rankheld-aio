import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: { select: vi.fn(), update: vi.fn() },
}));

vi.mock("#server/db", () => ({
  db: mocks.db,
}));

function selectChain(result: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => Promise.resolve(result));
  return chain;
}

function updateChain() {
  const chain: Record<string, unknown> = {};
  chain.set = vi.fn(() => chain);
  chain.where = vi.fn(() => Promise.resolve(undefined));
  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("recomputeSerpKeywordFrequency", () => {
  it("writes the MAX fetch_frequency across active tracked_keywords for the unit", async () => {
    const { recomputeSerpKeywordFrequency } = await import("../serp-keywords");
    mocks.db.select.mockReturnValueOnce(
      selectChain([{ fetchFrequency: "medium" }, { fetchFrequency: "high" }]),
    );
    const update = updateChain();
    mocks.db.update.mockReturnValueOnce(update);

    await recomputeSerpKeywordFrequency(42);

    expect(update.set).toHaveBeenCalledWith({ fetchFrequency: "high" });
  });

  it("falls back to medium when no active tracked_keywords remain", async () => {
    const { recomputeSerpKeywordFrequency } = await import("../serp-keywords");
    mocks.db.select.mockReturnValueOnce(selectChain([]));
    const update = updateChain();
    mocks.db.update.mockReturnValueOnce(update);

    await recomputeSerpKeywordFrequency(42);

    expect(update.set).toHaveBeenCalledWith({ fetchFrequency: "medium" });
  });
});
