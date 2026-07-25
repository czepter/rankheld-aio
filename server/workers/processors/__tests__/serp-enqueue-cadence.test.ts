import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: { select: vi.fn(), update: vi.fn() },
  enqueue: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: mocks.db }));
vi.mock("../../lib/serp/dataforseo", () => ({
  DataForSeoSerpProvider: vi.fn().mockImplementation(() => ({
    enqueue: mocks.enqueue,
  })),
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
  mocks.enqueue.mockResolvedValue([]);
  // Default for the in-flight-dedup open-tasks query (second db.select).
  mocks.db.select.mockReturnValue(selectChain([]));
});

describe("processSerpEnqueue cadence filter (daily-cron branch)", () => {
  it("skips a medium-frequency unit enqueued 2 days ago, includes a high one", async () => {
    const { processSerpEnqueue } = await import("../serp-enqueue");
    const now = Date.now();
    const twoDaysAgo = new Date(now - 2 * 24 * 60 * 60 * 1000);

    mocks.db.select.mockReturnValueOnce(
      selectChain([
        {
          id: 1,
          normalizedKeyword: "due today",
          locationCode: 2276,
          languageCode: "de",
          device: "desktop",
          fetchFrequency: "high",
          lastEnqueuedAt: twoDaysAgo,
        },
        {
          id: 2,
          normalizedKeyword: "not due yet",
          locationCode: 2276,
          languageCode: "de",
          device: "desktop",
          fetchFrequency: "medium",
          lastEnqueuedAt: twoDaysAgo,
        },
      ]),
    );
    mocks.db.update.mockReturnValueOnce(updateChain());

    const result = await processSerpEnqueue({ data: {} });

    expect(result.enqueued).toBe(1);
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    const [batch] = mocks.enqueue.mock.calls[0]!;
    expect(batch).toHaveLength(1);
    expect(batch[0].keyword).toBe("due today");
  });
});
