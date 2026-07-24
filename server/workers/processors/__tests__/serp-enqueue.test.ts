import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: { select: vi.fn(), update: vi.fn(), insert: vi.fn() },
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
});

describe("processSerpEnqueue daily-cron active guard (regression)", () => {
  it("filters the daily-cron branch to active serp_keywords only", () => {
    const source = readFileSync(
      "server/workers/processors/serp-enqueue.ts",
      "utf8",
    );
    // The branch with no explicit ids (daily cron) must filter on active=true —
    // this is the actual cost lever behind the admin pause toggle. If this
    // string disappears, pausing a keyword in the admin UI silently stops
    // working (the daily cron would keep fetching it).
    expect(source).toContain("eq(serpKeywords.active, true)");
  });
});

describe("processSerpEnqueue serp_task_log insert", () => {
  it("inserts a serp_task_log row per dispatched task, skipping null provider ids", async () => {
    const { processSerpEnqueue } = await import("../serp-enqueue");

    const onConflictDoNothingMock = vi.fn(async () => undefined);
    const insertValuesMock = vi.fn(() => ({
      onConflictDoNothing: onConflictDoNothingMock,
    }));
    const insertMock = vi.fn(() => ({ values: insertValuesMock }));
    mocks.db.insert = insertMock;
    mocks.enqueue.mockResolvedValueOnce([
      { providerTaskId: "task-1" },
      { providerTaskId: null },
    ]);
    mocks.db.select.mockReturnValueOnce(
      selectChain([
        {
          id: 10,
          normalizedKeyword: "a",
          locationCode: 1,
          languageCode: "de",
          device: "desktop",
          fetchFrequency: "high",
          lastEnqueuedAt: null,
        },
        {
          id: 11,
          normalizedKeyword: "b",
          locationCode: 1,
          languageCode: "de",
          device: "desktop",
          fetchFrequency: "high",
          lastEnqueuedAt: null,
        },
      ]),
    );
    mocks.db.update.mockReturnValueOnce(updateChain());

    await processSerpEnqueue({ data: {} });

    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(insertValuesMock).toHaveBeenCalledWith([
      { serpKeywordId: 10, providerTaskId: "task-1" },
    ]);
    // A retried BullMQ job could re-dispatch the same provider task; without
    // onConflictDoNothing the unique index on provider_task_id would throw
    // and abort the whole enqueue job.
    expect(onConflictDoNothingMock).toHaveBeenCalledTimes(1);
  });
});
