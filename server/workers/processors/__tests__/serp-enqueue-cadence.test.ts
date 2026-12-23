import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  // `insert` is needed now that the provider mock returns a task id: the
  // serp_task_log write is on the path a successful enqueue actually takes,
  // and this suite never reached it while the provider returned nothing.
  db: { select: vi.fn(), update: vi.fn(), insert: vi.fn() },
  enqueue: vi.fn(),
}));

// The spend guard has its own tests; here it lets every unit through.
vi.mock("#server/services/serp/enqueue-spend", () => ({
  createSkipCollector: () => ({
    unitsSkipped: 0,
    add: vi.fn(),
    countUnit: vi.fn(),
    flush: vi.fn(async () => undefined),
  }),
  planRankCheckBatch: async (batch: unknown[]) => ({
    postable: batch,
    payingProjects: undefined,
    withhold: async () => undefined,
    charged: async () => undefined,
    markPosted: () => undefined,
    settle: async () => undefined,
    finish: async () => undefined,
  }),
}));

vi.mock("#server/db", () => ({ db: mocks.db }));
// The claim is one `UPDATE … RETURNING`; enqueue-same-day.itest.ts covers it.
vi.mock("#server/repositories/transaction.repo", () => ({
  inTransaction: <T>(fn: () => Promise<T>) => fn(),
}));

vi.mock("#server/repositories/serp-keyword.repo", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  claimForPost: vi.fn(async (ids: number[]) => ids),
  releaseClaim: vi.fn(async () => undefined),
}));
vi.mock("#server/services/provider/task-ledger", () => ({
  recordPostedSerpTasks: vi.fn(async () => ({ complete: true })),
  recordUnconfirmedSerpTasks: vi.fn(async () => ({ complete: true })),
}));
vi.mock("../../lib/serp/dataforseo", () => ({
  DataForSeoSerpProvider: vi.fn(function () {
    return {
      enqueue: mocks.enqueue,
    };
  }),
}));

function selectChain(result: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => Promise.resolve(result));
  return chain;
}

function insertChain() {
  const chain: Record<string, unknown> = {};
  chain.values = vi.fn(() => chain);
  chain.onConflictDoNothing = vi.fn(() => Promise.resolve(undefined));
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
  // RE-RECORDED (spec 3.3). This used to resolve to `[]` — no provider task
  // ids at all — and the cadence test still asserted `enqueued: 1`, because
  // `enqueued` counted the batch regardless of what came back. That is the
  // defect this phase fixes, so the mock now returns what a working provider
  // returns and the assertion means what it says.
  mocks.enqueue.mockResolvedValue([{ providerTaskId: "task-1" }]);
  // Default for the in-flight-dedup open-tasks query (second db.select).
  mocks.db.select.mockReturnValue(selectChain([]));
  mocks.db.insert.mockReturnValue(insertChain());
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
          active: true,
          fetchFrequency: "high",
          lastEnqueuedAt: twoDaysAgo,
        },
        {
          id: 2,
          normalizedKeyword: "not due yet",
          locationCode: 2276,
          languageCode: "de",
          device: "desktop",
          active: true,
          fetchFrequency: "medium",
          lastEnqueuedAt: twoDaysAgo,
        },
      ]),
    );
    mocks.db.update.mockReturnValueOnce(updateChain());

    const result = await processSerpEnqueue({ data: {} });

    expect(result.enqueued).toBe(1);
    expect(result.droppedNoTaskId).toBe(0);
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    const [batch] = mocks.enqueue.mock.calls[0]!;
    expect(batch).toHaveLength(1);
    expect(batch[0].keyword).toBe("due today");
  });
});
