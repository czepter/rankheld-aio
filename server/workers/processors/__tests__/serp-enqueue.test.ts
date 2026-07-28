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
  // Default for the in-flight-dedup open-tasks query (second db.select);
  // per-test .mockReturnValueOnce covers the first (keyword) select.
  mocks.db.select.mockReturnValue(selectChain([]));
});

// Slices a named function's body out of `src` so an assertion pins the call
// site rather than a mere declaration elsewhere in the file.
function extractFnBody(src: string, exportSignature: string) {
  const start = src.indexOf(exportSignature);
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf("\n}", start);
  return src.slice(start, end);
}

describe("processSerpEnqueue daily-cron active guard (regression)", () => {
  it("filters the daily-cron branch to active serp_keywords only", () => {
    // Sub-project 5 moved the query out of this adapter and into
    // server/repositories/serp-keyword.repo.ts's `findAllActive` (the
    // daily-cron branch's data source — see server/services/serp/enqueue.ts).
    // `eq(serpKeywords.active, true)` also appears in that same repo file's
    // `selectPendingVolumeUnits`, so a bare file-level `toContain` would stay
    // green even if `findAllActive` lost its filter; `extractFnBody` pins the
    // assertion to `findAllActive`'s own body instead.
    //
    // This is the actual cost lever behind the admin pause toggle. If the
    // predicate disappears from here, pausing a keyword in the admin UI
    // silently stops working (the daily cron would keep fetching it).
    const repoSource = readFileSync(
      "server/repositories/serp-keyword.repo.ts",
      "utf8",
    );
    const findAllActiveBody = extractFnBody(
      repoSource,
      "export async function findAllActive(",
    );
    expect(findAllActiveBody).toContain("eq(serpKeywords.active, true)");

    // The adapter itself must no longer touch the database directly — a raw
    // query (or a re-inlined table import) creeping back in here would defeat
    // the whole point of routing this through the repository above. Broad
    // form (not the narrower `'from "#server/db"'`) so a
    // `#server/db/schema.postgres` table import trips it too.
    const adapterSource = readFileSync(
      "server/workers/processors/serp-enqueue.ts",
      "utf8",
    );
    expect(adapterSource).not.toContain("#server/db");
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

describe("processSerpEnqueue in-flight dedup", () => {
  function makeUnit(id: number, keyword: string) {
    return {
      id,
      normalizedKeyword: keyword,
      locationCode: 1,
      languageCode: "de",
      device: "desktop",
      fetchFrequency: "high",
      lastEnqueuedAt: null,
    };
  }

  it("skips a unit with an open (unretrieved, non-abandoned) task and posts only the rest", async () => {
    const insertValuesMock = vi.fn(() => ({
      onConflictDoNothing: vi.fn(async () => undefined),
    }));
    mocks.db.insert = vi.fn(() => ({ values: insertValuesMock }));
    mocks.db.update.mockReturnValueOnce(updateChain());
    mocks.enqueue.mockResolvedValueOnce([{ providerTaskId: "task-11" }]);

    // First select = keyword rows; second = open-tasks (unit 10 in flight).
    mocks.db.select
      .mockReturnValueOnce(selectChain([makeUnit(10, "a"), makeUnit(11, "b")]))
      .mockReturnValueOnce(selectChain([{ serpKeywordId: 10 }]));

    const { processSerpEnqueue } = await import("../serp-enqueue");
    const result = await processSerpEnqueue({
      data: { serpKeywordIds: [10, 11] },
    });

    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    const [batch] = mocks.enqueue.mock.calls[0]!;
    expect(batch).toHaveLength(1);
    expect(batch[0].tag).toContain(":11");
    expect(result).toEqual({ enqueued: 1, skippedInFlight: 1 });
  });

  it("posts nothing and reports skippedInFlight when every unit is in flight", async () => {
    mocks.db.insert = vi.fn();
    mocks.db.select
      .mockReturnValueOnce(selectChain([makeUnit(10, "a")]))
      .mockReturnValueOnce(selectChain([{ serpKeywordId: 10 }]));

    const { processSerpEnqueue } = await import("../serp-enqueue");
    const result = await processSerpEnqueue({
      data: { serpKeywordIds: [10] },
    });

    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(mocks.db.insert).not.toHaveBeenCalled();
    expect(result).toEqual({ enqueued: 0, skippedInFlight: 1 });
  });
});
