import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { extractFnBody } from "#server/test/source-scope";

const mocks = vi.hoisted(() => ({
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
// The cost ledger has its own integration test; here it must not touch the mocked db.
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

describe("processSerpEnqueue daily-cron active guard (regression)", () => {
  it("filters the daily-cron branch to admin-active, actively tracked serp_keywords only", () => {
    // Sub-project 5 moved the query out of this adapter and into
    // server/repositories/serp-keyword.repo.ts's `findAllMeasurable` (the
    // daily-cron branch's data source — see server/services/serp/enqueue.ts).
    // `eq(serpKeywords.active, true)` also appears in that same repo file's
    // `selectPendingVolumeUnits`, so a bare file-level `toContain` would stay
    // green even if `findAllMeasurable` lost its filter; `extractFnBody` pins
    // the assertion to `findAllMeasurable`'s own body instead.
    //
    // Two levers, both pinned here. `serp_keywords.active` is the admin pause
    // toggle: if the predicate disappears, pausing a keyword in the admin UI
    // silently stops working. `activeTrackingExists` is "some project actively
    // tracks the unit": if it disappears, a unit whose trackings are all
    // paused (or whose project was deleted) is measured forever, and pausing
    // even makes it more expensive (cadence falls back to weekly).
    const repoSource = readFileSync(
      "server/repositories/serp-keyword.repo.ts",
      "utf8",
    );
    const findAllMeasurableBody = extractFnBody(
      repoSource,
      "export async function findAllMeasurable(",
    );
    expect(findAllMeasurableBody).toContain("eq(serpKeywords.active, true)");
    expect(findAllMeasurableBody).toContain(
      "activeTrackingExists(serpKeywords.id)",
    );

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

describe("every planner checks for an active tracking (regression)", () => {
  // One predicate, `activeTrackingExists`, decides "this unit is measured".
  // A future reader that checks only `serp_keywords.active` would bring the
  // paused units back. These pin each planner's own function body.
  const read = (path: string) => readFileSync(path, "utf8");

  it("the explicit-id branch (first measurement, retries) uses it", () => {
    const body = extractFnBody(
      read("server/repositories/serp-keyword.repo.ts"),
      "export async function findMeasurableByIds(",
    );
    expect(body).toContain("activeTrackingExists(serpKeywords.id)");
    // The admin pause stays out of this branch on purpose: a first measurement
    // of an admin-paused unit still goes out.
    expect(body).not.toContain("serpKeywords.active");
  });

  it("the search-volume sweep uses it", () => {
    const body = extractFnBody(
      read("server/repositories/serp-keyword.repo.ts"),
      "export async function selectPendingVolumeUnits(",
    );
    expect(body).toContain("activeTrackingExists(serpKeywords.id)");
    expect(body).toContain("eq(serpKeywords.active, true)");
  });

  it("the placeholder sweep needs an active tracking activated before the day", () => {
    const body = extractFnBody(
      read("server/repositories/serp-measurement.repo.ts"),
      "export async function listActiveUnitsLackingRowOn(",
    );
    expect(body).toContain("t.serp_keyword_id = k.id AND t.active");
    expect(body).toContain("t.activated_at <");
    expect(body).toContain("WHERE k.active");
  });

  it("the shared fragment is an EXISTS on active trackings", () => {
    const body = extractFnBody(
      read("server/repositories/tracked-keyword.repo.ts"),
      "export function activeTrackingExists(",
    );
    expect(body).toContain("EXISTS");
    expect(body).toContain("t.serp_keyword_id =");
    expect(body).toContain("t.active");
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
          active: true,
          fetchFrequency: "high",
          lastEnqueuedAt: null,
        },
        {
          id: 11,
          normalizedKeyword: "b",
          locationCode: 1,
          languageCode: "de",
          device: "desktop",
          active: true,
          fetchFrequency: "high",
          lastEnqueuedAt: null,
        },
      ]),
    );
    mocks.db.update.mockReturnValueOnce(updateChain());

    await processSerpEnqueue({ data: {} });

    expect(insertMock).toHaveBeenCalledTimes(1);
    expect(insertValuesMock).toHaveBeenCalledWith([
      { serpKeywordId: 10, providerTaskId: "task-1", costUsd: null },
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
      active: true,
      fetchFrequency: "high",
      lastEnqueuedAt: null,
    };
  }

  /**
   * The defect this pins is a silent, paid one. DataForSEO can accept a batch
   * and return no task id for an entry. Before this fix such a unit was
   * counted in `enqueued` AND had `lastEnqueuedAt` stamped, which is the
   * cadence gate — so it was simultaneously invisible to the reconcile sweep
   * (no serp_task_log row to find) and ineligible for re-enqueue until its
   * next window. The keyword stopped being measured and every counter still
   * added up, which is precisely why nobody would notice.
   */
  it("does not count or stamp a unit the provider returned no task id for", async () => {
    const insertValuesMock = vi.fn(() => ({
      onConflictDoNothing: vi.fn(async () => undefined),
    }));
    mocks.db.insert = vi.fn(() => ({ values: insertValuesMock }));
    const updateSetMock = vi.fn(() => ({
      where: vi.fn(async () => undefined),
    }));
    mocks.db.update.mockReturnValueOnce({ set: updateSetMock });

    // Unit 10 gets a task id, unit 11 does not.
    mocks.enqueue.mockResolvedValueOnce([{ providerTaskId: "task-10" }, {}]);
    mocks.db.select
      .mockReturnValueOnce(selectChain([makeUnit(10, "a"), makeUnit(11, "b")]))
      .mockReturnValueOnce(selectChain([]));

    const { processSerpEnqueue } = await import("../serp-enqueue");
    const result = await processSerpEnqueue({
      data: { serpKeywordIds: [10, 11] },
    });

    expect(result).toEqual({
      enqueued: 1,
      skippedInFlight: 0,
      droppedNoTaskId: 1,
      skippedSpendLimit: 0,
      unconfirmed: 0,
      deferred: 0,
    });

    // Only the unit that actually reached the provider is logged. The
    // matching "only that one is stamped" assertion lives in
    // serp-enqueue-drop.test.ts, which mocks the repository so it can read
    // the id list directly rather than through a Drizzle SQL object.
    expect(insertValuesMock).toHaveBeenCalledWith([
      { serpKeywordId: 10, providerTaskId: "task-10", costUsd: null },
    ]);
    expect(updateSetMock).toHaveBeenCalledTimes(1);
  });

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
    // RE-RECORDED (spec 3.3): the result gained `droppedNoTaskId`, the
    // third outcome that used to be counted as `enqueued`.
    expect(result).toEqual({
      enqueued: 1,
      skippedInFlight: 1,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
      unconfirmed: 0,
      deferred: 0,
    });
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
    // RE-RECORDED (spec 3.3): see above.
    expect(result).toEqual({
      enqueued: 0,
      skippedInFlight: 1,
      droppedNoTaskId: 0,
      skippedSpendLimit: 0,
      unconfirmed: 0,
      deferred: 0,
    });
  });
});
