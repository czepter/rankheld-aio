import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: {
    insert: vi.fn(),
    update: vi.fn(),
    select: vi.fn(),
  },
  recordWorkerTaskEvent: vi.fn(async () => true),
  publishProjectEvent: vi.fn(async () => undefined),
  createSerpMeasurementCompleteEvent: vi.fn((serpKeywordId, date) => ({
    type: "serp-measurement-complete",
    serpKeywordId,
    date,
  })),
  storageSetItem: vi.fn(async () => undefined),
  recordMeasuredResult: vi.fn(async () => undefined),
  recordFailedResult: vi.fn(async () => undefined),
  findByUnitDate: vi.fn(async (): Promise<unknown> => null),
  shouldRecheckMiss: vi.fn(async () => false),
  planRetry: vi.fn(async (_id: number, previous: number) => previous),
}));

// Own positions are stored with the ranking; their computation is covered in
// own-positions.test.ts and the write-path itests.
vi.mock("#server/services/serp/own-positions", () => ({
  ownPositionRowsForRanking: async () => [],
}));
vi.mock("#server/repositories/serp-day-withheld.repo", () => ({
  copyToDate: vi.fn(async () => undefined),
}));
vi.mock("#server/db", () => ({ db: mocks.db }));
// The cost ledger has its own integration test; here it must not touch the mocked db.
vi.mock("#server/services/provider/task-ledger", () => ({
  adjustPostedSerpTaskCost: vi.fn(async () => undefined),
}));
// The real logger validates the whole server env on first use.
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: mocks.recordWorkerTaskEvent,
}));
vi.mock("#server/services/events/project-events", () => ({
  publishProjectEvent: mocks.publishProjectEvent,
  createSerpMeasurementCompleteEvent: mocks.createSerpMeasurementCompleteEvent,
  createSerpMeasurementPartialEvent: vi.fn((input) => ({
    type: "serp-measurement-partial",
    ...input,
  })),
  createSerpMeasurementFailedEvent: vi.fn((input) => ({
    type: "serp-measurement-failed",
    ...input,
  })),
}));
// The measurement + ranking + task-log + last_measured_at writes are one
// transaction inside this repo; its own behaviour is covered by the
// integration test, here we pin what the service hands it.
vi.mock("#server/repositories/serp-measurement.repo", () => ({
  recordMeasuredResult: mocks.recordMeasuredResult,
  recordFailedResult: mocks.recordFailedResult,
  findByUnitDate: mocks.findByUnitDate,
}));
// recordTaskFailure schedules its retry through the module-internal planRetry,
// which the partial mock below cannot intercept — stub the queue instead.
vi.mock("#server/workers/queues", () => ({
  queues: { serpEnqueue: { add: vi.fn(async () => undefined) } },
}));
vi.mock("../measurement", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../measurement")>();
  return {
    ...actual,
    resolveStartedAt: async (_id: string | null, fallback: Date) => fallback,
    planRetry: mocks.planRetry,
  };
});
vi.mock("../miss-recheck", () => ({
  shouldRecheckMiss: mocks.shouldRecheckMiss,
}));
// Was `vi.stubGlobal("useStorage", ...)`: raw payloads went through the Nitro
// `useStorage` auto-import, which only exists in the server process, so the
// worker silently stored nothing. import.ts now imports a real client from
// server/infra/serp-raw-storage.ts, which is a normal module boundary.
vi.mock("#server/infra/serp-raw-storage", () => ({
  getSerpRawStorage: () => ({ setItem: mocks.storageSetItem }),
}));

const mocks_fetchSerpTaskResult = vi.fn();
const mocks_resolveGotoUrls = vi.fn();
vi.mock("#server/workers/lib/serp/dataforseo", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("#server/workers/lib/serp/dataforseo")
    >();
  return {
    ...actual,
    DataForSeoSerpProvider: vi.fn(function () {
      return {
        fetchSerpTaskResult: mocks_fetchSerpTaskResult,
        resolveGotoUrls: mocks_resolveGotoUrls,
      };
    }),
  };
});

function insertChain() {
  const chain: Record<string, unknown> = {};
  chain.values = vi.fn(() => chain);
  chain.onConflictDoUpdate = vi.fn(async () => undefined);
  return chain;
}

function updateChain() {
  const chain: Record<string, unknown> = {};
  chain.set = vi.fn(() => chain);
  chain.where = vi.fn(async () => undefined);
  return chain;
}

// Thenable so a caller that awaits directly off `.where(...)` (e.g.
// tracked-keyword.repo.ts's `listProjectIdsBySerpKeywordId`) gets `result`,
// while a caller that chains `.limit(1)` after `.where(...)` (e.g.
// serp-keyword.repo.ts's `findByUnit`) also resolves to `result` — matches
// real Drizzle query builders, which are both awaitable and chainable.
function selectChain(result: unknown[]) {
  const chain: Record<string, unknown> = {};
  chain.from = vi.fn(() => chain);
  chain.where = vi.fn(() => chain);
  chain.limit = vi.fn(() => Promise.resolve(result));
  chain.then = (resolve: (value: unknown[]) => unknown) => resolve(result);
  return chain;
}

/** The answer of the `serp_task_log` existence check for a logged task. */
const loggedTask = () => selectChain([{ providerTaskId: "task-x" }]);

function buildSerpPayload(overrides: { tag?: string } = {}) {
  return {
    tasks: [
      {
        id: "task-123",
        tag: overrides.tag ?? "run-abc:42",
        cost: 0.006,
        // one page asked for, so the one result below is a complete list
        data: { depth: 10 },
        result: [
          {
            keyword: "seo tool",
            items: [
              {
                type: "organic",
                rank_group: 1,
                url: "https://example.com/seo",
                domain: "example.com",
                title: "Example SEO",
              },
            ],
          },
        ],
      },
    ],
  };
}

describe("importSerpResult", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.insert.mockReturnValue(insertChain());
    mocks.db.update.mockReturnValue(updateChain());
    mocks.db.select.mockReturnValue(selectChain([]));
  });

  it("upserts serp_rankings, updates last_measured_at, and marks the serp_task_log row retrieved", async () => {
    const { importSerpResult } = await import("../import");

    const result = await importSerpResult(buildSerpPayload(), "{}");

    expect(result).toEqual({ ok: true, serpKeywordId: 42 });
    // ranking + measurement + retrieval mark + last_measured_at in ONE repo
    // transaction call
    expect(mocks.recordMeasuredResult).toHaveBeenCalledTimes(1);
    expect(mocks.recordMeasuredResult).toHaveBeenCalledWith(
      expect.objectContaining({
        providerTaskId: "task-123",
        ranking: expect.objectContaining({ serpKeywordId: 42 }),
        measurement: expect.objectContaining({
          serpKeywordId: 42,
          status: "ok",
        }),
      }),
    );
    // tag resolved to an id — no unit lookup, only the project fan-out select
    expect(mocks.db.select).toHaveBeenCalledTimes(1);
  });

  it("treats a reported cost of 0 as not reported, so the recorded cost survives", async () => {
    const { adjustPostedSerpTaskCost } =
      await import("#server/services/provider/task-ledger");
    const { importSerpResult } = await import("../import");

    const payload = buildSerpPayload();
    payload.tasks[0]!.cost = 0;
    await importSerpResult(payload, "{}");

    expect(mocks.recordMeasuredResult).toHaveBeenCalledWith(
      expect.objectContaining({ costUsd: null }),
    );
    expect(adjustPostedSerpTaskCost).toHaveBeenCalledWith("task-123", null);
  });

  it("passes a positive reported cost on", async () => {
    const { adjustPostedSerpTaskCost } =
      await import("#server/services/provider/task-ledger");
    const { importSerpResult } = await import("../import");

    await importSerpResult(buildSerpPayload(), "{}");

    expect(mocks.recordMeasuredResult).toHaveBeenCalledWith(
      expect.objectContaining({ costUsd: 0.006 }),
    );
    expect(adjustPostedSerpTaskCost).toHaveBeenCalledWith("task-123", 0.006);
  });

  it("resolves by unit key when the tag is unparseable but the keyword unit exists", async () => {
    // First select = task-log check (logged); second = unit lookup (found id
    // 77); third = project fan-out (none).
    mocks.db.select
      .mockReturnValueOnce(loggedTask())
      .mockReturnValueOnce(selectChain([{ id: 77 }]))
      .mockReturnValue(selectChain([]));

    const { importSerpResult } = await import("../import");

    const payload = {
      tasks: [
        {
          id: "task-x",
          tag: "legacy-no-id",
          data: {
            keyword: "seo tool",
            location_code: 2276,
            language_code: "de",
            device: "desktop",
          },
          result: [
            {
              items: [
                {
                  type: "organic",
                  rank_group: 1,
                  url: "https://example.com/seo",
                  domain: "example.com",
                  title: "Example SEO",
                },
              ],
            },
          ],
        },
      ],
    };

    const result = await importSerpResult(payload, "{}");

    expect(result).toEqual({ ok: true, serpKeywordId: 77 });
    expect(mocks.recordMeasuredResult).toHaveBeenCalledTimes(1);
  });

  it("returns unresolved-tag when the tag is bad AND no matching unit exists", async () => {
    // logged task, but the unit lookup finds nothing
    mocks.db.select
      .mockReturnValueOnce(loggedTask())
      .mockReturnValue(selectChain([]));

    const { importSerpResult } = await import("../import");

    const payload = {
      tasks: [
        {
          id: "task-x",
          tag: "legacy-no-id",
          data: {
            keyword: "untracked keyword",
            location_code: 1,
            language_code: "en",
            device: "desktop",
          },
          result: [{ items: [] }],
        },
      ],
    };

    const result = await importSerpResult(payload, "{}");

    expect(result).toEqual({ ok: false, reason: "unresolved-tag" });
    expect(mocks.recordMeasuredResult).not.toHaveBeenCalled();
    expect(mocks.recordFailedResult).not.toHaveBeenCalled();
  });

  it("dates the ranking by the payload's crawl datetime, not the import day", async () => {
    const { importSerpResult } = await import("../import");

    const payload = {
      tasks: [
        {
          id: "task-123",
          tag: "run-abc:42",
          result: [
            {
              datetime: "2026-07-23 09:00:00 +00:00",
              items: [
                {
                  type: "organic",
                  rank_group: 1,
                  url: "https://example.com/seo",
                  domain: "example.com",
                  title: "Example SEO",
                },
              ],
            },
          ],
        },
      ],
    };

    await importSerpResult(payload, "{}");

    expect(mocks.recordMeasuredResult).toHaveBeenCalledWith(
      expect.objectContaining({
        ranking: expect.objectContaining({ date: "2026-07-23" }),
        measurement: expect.objectContaining({ date: "2026-07-23" }),
      }),
    );
  });

  it("rejects a not-ready payload (status_code != 20000) without writing anything", async () => {
    const { importSerpResult } = await import("../import");

    const result = await importSerpResult(
      {
        tasks: [
          {
            id: "x",
            status_code: 40602,
            status_message: "Task In Queue.",
            tag: "run-abc:42",
          },
        ],
      },
      "{}",
    );

    expect(result).toEqual({
      ok: false,
      reason: "not-ready",
      statusCode: 40602,
      statusMessage: "Task In Queue.",
    });
    expect(mocks.db.insert).not.toHaveBeenCalled();
    expect(mocks.db.update).not.toHaveBeenCalled();
  });

  it("returns unresolved-tag and does not write anything for an unparseable tag", async () => {
    mocks.db.select
      .mockReturnValueOnce(loggedTask())
      .mockReturnValue(selectChain([]));
    const { importSerpResult } = await import("../import");

    const result = await importSerpResult(
      buildSerpPayload({ tag: "run-abc:not-a-number" }),
      "{}",
    );

    expect(result).toEqual({ ok: false, reason: "unresolved-tag" });
    expect(mocks.recordMeasuredResult).not.toHaveBeenCalled();
    expect(mocks.db.insert).not.toHaveBeenCalled();
    expect(mocks.db.update).not.toHaveBeenCalled();
  });

  // Replaces "imports successfully when global useStorage is unavailable".
  // Storage is no longer something that can be absent — it is a real client
  // both processes import — so the failure worth pinning is the write itself
  // rejecting (full disk, bad mount, EACCES on an unwritable directory, which
  // is what production actually had). The ranking row must survive it: the raw
  // copy is for reprocessing, and losing it must not cost us the measurement.
  it("keeps the ranking row when the raw payload write fails", async () => {
    mocks.storageSetItem.mockRejectedValueOnce(
      Object.assign(new Error("EACCES: permission denied"), { code: "EACCES" }),
    );
    const { importSerpResult } = await import("../import");
    const result = await importSerpResult(buildSerpPayload(), "{}");

    expect(result).toEqual({ ok: true, serpKeywordId: 42 });
    expect(mocks.recordMeasuredResult).toHaveBeenCalledWith(
      expect.objectContaining({
        ranking: expect.objectContaining({ rawStorageKey: null }),
      }),
    );
  });

  it("records the storage key on the ranking row when the write succeeds", async () => {
    const { importSerpResult } = await import("../import");
    const result = await importSerpResult(buildSerpPayload(), "{}");

    expect(result).toEqual({ ok: true, serpKeywordId: 42 });
    expect(mocks.storageSetItem).toHaveBeenCalledWith(
      expect.stringMatching(/^42\/\d{4}-\d{2}-\d{2}\/.+\.json$/),
      "{}",
    );
    expect(mocks.recordMeasuredResult).toHaveBeenCalledWith(
      expect.objectContaining({
        ranking: expect.objectContaining({
          rawStorageKey: expect.stringMatching(
            /^42\/\d{4}-\d{2}-\d{2}\/.+\.json$/,
          ),
        }),
      }),
    );
  });
});

function organic(rank: number) {
  return {
    type: "organic",
    rank_group: rank,
    url: `https://example.com/${rank}`,
    domain: "example.com",
    title: `Result ${rank}`,
  };
}

function payloadWith(ranks: number[], depth = 30, extra: object = {}) {
  return {
    tasks: [
      {
        id: "task-123",
        tag: "run-abc:42",
        data: { depth },
        ...extra,
        result: [{ items: ranks.map(organic) }],
      },
    ],
  };
}

describe("importSerpResult goto resolution", () => {
  const GOTO =
    "https://google.com/goto?url=https%3A%2F%2Fwww.example.com%2Fseo";

  function gotoPayload() {
    const payload = buildSerpPayload();
    const item = payload.tasks[0]!.result[0]!.items[0]!;
    item.url = GOTO;
    item.domain = "google.com";
    return payload;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.insert.mockReturnValue(insertChain());
    mocks.db.update.mockReturnValue(updateChain());
    mocks.db.select.mockReturnValue(selectChain([]));
  });

  it("imports the resolved domain, stores the resolved raw copy and audits the resolution", async () => {
    mocks_resolveGotoUrls.mockResolvedValue(
      new Map([[GOTO, "https://www.example.com/seo"]]),
    );
    const { importSerpResult } = await import("../import");

    const result = await importSerpResult(gotoPayload(), "original-raw");

    expect(result).toEqual({ ok: true, serpKeywordId: 42 });
    expect(mocks_resolveGotoUrls).toHaveBeenCalledWith([GOTO]);
    const call = mocks.recordMeasuredResult.mock.calls[0]![0] as {
      ranking: { items: { domain: string; url: string }[] };
    };
    expect(call.ranking.items[0]).toMatchObject({
      domain: "www.example.com",
      url: "https://www.example.com/seo",
    });
    const stored = JSON.parse(mocks.storageSetItem.mock.calls[0]![1] as string);
    expect(stored.tasks[0].result[0].items[0]).toMatchObject({
      url: "https://www.example.com/seo",
      goto_url: GOTO,
    });
    expect(mocks.recordWorkerTaskEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "api",
        taskName: "serp-goto-resolve",
        eventType: "completed",
        status: "success",
        summary: expect.objectContaining({
          providerTaskId: "task-123",
          gotoTotal: 1,
          resolved: 1,
          unresolved: 0,
        }),
      }),
    );
  });

  it("still imports when a goto url stays unresolved, and audits it as failure", async () => {
    mocks_resolveGotoUrls.mockResolvedValue(new Map());
    const { importSerpResult } = await import("../import");

    const result = await importSerpResult(gotoPayload(), "{}");

    expect(result).toEqual({ ok: true, serpKeywordId: 42 });
    expect(mocks.recordWorkerTaskEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        taskName: "serp-goto-resolve",
        status: "failure",
        summary: expect.objectContaining({ resolved: 0, unresolved: 1 }),
      }),
    );
  });

  it("propagates a converter error and writes nothing", async () => {
    mocks_resolveGotoUrls.mockRejectedValue(new Error("converter down"));
    const { importSerpResult } = await import("../import");

    await expect(importSerpResult(gotoPayload(), "{}")).rejects.toThrow(
      "converter down",
    );
    expect(mocks.recordMeasuredResult).not.toHaveBeenCalled();
    expect(mocks.recordFailedResult).not.toHaveBeenCalled();
    expect(mocks.storageSetItem).not.toHaveBeenCalled();
  });

  it("never touches the converter for a payload without goto urls", async () => {
    const { importSerpResult } = await import("../import");

    await importSerpResult(buildSerpPayload(), "{}");

    expect(mocks_resolveGotoUrls).not.toHaveBeenCalled();
    expect(mocks.recordWorkerTaskEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ taskName: "serp-goto-resolve" }),
    );
  });
});

describe("importSerpResult measurement diagnostics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.insert.mockReturnValue(insertChain());
    mocks.db.update.mockReturnValue(updateChain());
    mocks.db.select.mockReturnValue(selectChain([]));
    mocks.findByUnitDate.mockResolvedValue(null);
  });

  it("stores ok with the requested depth echoed from the task", async () => {
    const { importSerpResult } = await import("../import");
    const ranks = Array.from({ length: 30 }, (_, i) => i + 1);

    await importSerpResult(payloadWith(ranks, 30), "{}");

    expect(mocks.recordMeasuredResult).toHaveBeenCalledWith(
      expect.objectContaining({
        measurement: expect.objectContaining({
          status: "ok",
          depthRequested: 30,
          depthFetched: 30,
          pagesRequested: 3,
          pagesOk: 3,
          failedPages: [],
          errorCode: null,
          provider: "dataforseo",
          providerTaskId: "task-123",
          serpFeatures: expect.objectContaining({ organic_count: 30 }),
        }),
      }),
    );
  });

  // RANKH-115: a list that ends early is stored with the depth it reached and
  // costs nothing more: no retry, no miss recheck.
  it("stores a short list with its delivered depth and buys no further query", async () => {
    const { importSerpResult } = await import("../import");
    mocks.shouldRecheckMiss.mockResolvedValue(true);
    const ranks = Array.from({ length: 30 }, (_, i) => i + 1);

    await importSerpResult(payloadWith(ranks, 50), "{}");

    expect(mocks.recordMeasuredResult).toHaveBeenCalledWith(
      expect.objectContaining({
        ranking: expect.objectContaining({ serpKeywordId: 42 }),
        measurement: expect.objectContaining({
          status: "partial",
          depthRequested: 50,
          depthFetched: 30,
          failedPages: [],
          retryCount: 0,
        }),
      }),
    );
    expect(mocks.planRetry).not.toHaveBeenCalled();
    expect(mocks.shouldRecheckMiss).not.toHaveBeenCalled();
    mocks.shouldRecheckMiss.mockResolvedValue(false);
  });

  // RANKH-169: a gapless list ending at 27 of 50 counts as measured to 30,
  // but it is not the depth ordered: still no retry and no miss recheck.
  it("buys no recheck for a gapless list ending at 27 of 50 while Google reports more", async () => {
    const { importSerpResult } = await import("../import");
    mocks.shouldRecheckMiss.mockResolvedValue(true);
    const payload = payloadWith(
      Array.from({ length: 27 }, (_, i) => i + 1),
      50,
    );
    (payload.tasks[0]!.result[0] as Record<string, unknown>).se_results_count =
      4200;

    await importSerpResult(payload, "{}");

    expect(mocks.recordMeasuredResult).toHaveBeenCalledWith(
      expect.objectContaining({
        measurement: expect.objectContaining({
          status: "partial",
          depthRequested: 50,
          depthFetched: 30,
          retryCount: 0,
        }),
      }),
    );
    expect(mocks.planRetry).not.toHaveBeenCalled();
    expect(mocks.shouldRecheckMiss).not.toHaveBeenCalled();
    mocks.shouldRecheckMiss.mockResolvedValue(false);
  });

  it("marks the measurement when the poisoned-SERP check restored it from the web", async () => {
    const { importSerpResult } = await import("../import");
    const payload = payloadWith([1, 2, 3], 10);
    (payload.tasks[0]!.result[0]!.items[0] as Record<string, unknown>).checks =
      ["from_web"];

    await importSerpResult(payload, "{}");

    expect(mocks.recordMeasuredResult).toHaveBeenCalledWith(
      expect.objectContaining({
        measurement: expect.objectContaining({ restoredFromWeb: true }),
      }),
    );
    expect(mocks.recordWorkerTaskEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        taskName: "serp-fetch",
        summary: expect.objectContaining({ restoredFromWeb: true }),
      }),
    );
  });

  it("leaves restoredFromWeb off for a clean SERP", async () => {
    const { importSerpResult } = await import("../import");

    await importSerpResult(payloadWith([1, 2, 3], 10), "{}");

    expect(mocks.recordMeasuredResult).toHaveBeenCalledWith(
      expect.objectContaining({
        measurement: expect.objectContaining({ restoredFromWeb: false }),
      }),
    );
  });

  it("stores partial, keeps the ranking row, and emits the partial event", async () => {
    const { importSerpResult } = await import("../import");
    mocks.db.select.mockReturnValue(selectChain([{ projectId: 9 }]));
    // page 2 of 3 is missing from the answer
    const ranks = [
      ...Array.from({ length: 10 }, (_, i) => i + 1),
      ...Array.from({ length: 10 }, (_, i) => i + 21),
    ];

    const result = await importSerpResult(payloadWith(ranks, 30), "{}");

    expect(result).toEqual({ ok: true, serpKeywordId: 42 });
    expect(mocks.recordMeasuredResult).toHaveBeenCalledWith(
      expect.objectContaining({
        ranking: expect.objectContaining({ serpKeywordId: 42 }),
        measurement: expect.objectContaining({
          status: "partial",
          depthFetched: 10,
          failedPages: [2],
        }),
      }),
    );
    expect(mocks.recordWorkerTaskEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "success",
        summary: expect.objectContaining({
          status: "partial",
          projectEventType: "serp-measurement-partial",
        }),
      }),
    );
    expect(mocks.publishProjectEvent).toHaveBeenCalledWith(
      9,
      expect.objectContaining({ type: "serp-measurement-partial" }),
    );
    expect(mocks.createSerpMeasurementCompleteEvent).not.toHaveBeenCalled();
  });

  it("treats an empty 200 as failure: no ranking row, failed event", async () => {
    const { importSerpResult } = await import("../import");
    mocks.db.select.mockReturnValue(selectChain([{ projectId: 9 }]));

    const result = await importSerpResult(payloadWith([], 20), "{}");

    expect(result).toEqual({ ok: true, serpKeywordId: 42 });
    expect(mocks.recordMeasuredResult).not.toHaveBeenCalled();
    expect(mocks.recordFailedResult).toHaveBeenCalledWith(
      expect.objectContaining({
        measurement: expect.objectContaining({
          status: "empty",
          depthFetched: 0,
          errorCode: "empty_response",
        }),
      }),
    );
    expect(mocks.recordWorkerTaskEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "failed",
        status: "failure",
        summary: expect.objectContaining({ status: "empty" }),
      }),
    );
    expect(mocks.publishProjectEvent).toHaveBeenCalledWith(
      9,
      expect.objectContaining({ type: "serp-measurement-failed" }),
    );
  });

  it("carries the retry count of an earlier attempt that day", async () => {
    mocks.findByUnitDate.mockResolvedValue({
      status: "partial",
      retryCount: 1,
    });
    const { importSerpResult } = await import("../import");
    const ranks = Array.from({ length: 20 }, (_, i) => i + 1);

    await importSerpResult(payloadWith(ranks, 20), "{}");

    expect(mocks.recordMeasuredResult).toHaveBeenCalledWith(
      expect.objectContaining({
        measurement: expect.objectContaining({ status: "ok", retryCount: 1 }),
      }),
    );
  });

  it("schedules one recheck when an ok crawl lost a tracked rank", async () => {
    mocks.shouldRecheckMiss.mockResolvedValueOnce(true);
    mocks.planRetry.mockResolvedValueOnce(1);
    const { importSerpResult } = await import("../import");
    const ranks = Array.from({ length: 20 }, (_, i) => i + 1);

    await importSerpResult(payloadWith(ranks, 20), "{}");

    expect(mocks.planRetry).toHaveBeenCalledWith(42, 0);
    expect(mocks.recordMeasuredResult).toHaveBeenCalledWith(
      expect.objectContaining({
        measurement: expect.objectContaining({ status: "ok", retryCount: 1 }),
      }),
    );
  });

  it("lets the recheck's answer stand instead of rechecking again", async () => {
    mocks.findByUnitDate.mockResolvedValue({ status: "ok", retryCount: 1 });
    mocks.shouldRecheckMiss.mockResolvedValue(true);
    const { importSerpResult } = await import("../import");
    const ranks = Array.from({ length: 20 }, (_, i) => i + 1);

    await importSerpResult(payloadWith(ranks, 20), "{}");

    expect(mocks.shouldRecheckMiss).not.toHaveBeenCalled();
    expect(mocks.planRetry).not.toHaveBeenCalled();
  });

  it("records a terminal provider error as a failed measurement and still reports not-ready", async () => {
    const { importSerpResult } = await import("../import");

    const result = await importSerpResult(
      {
        tasks: [
          {
            id: "x",
            status_code: 50000,
            status_message: "Internal Error.",
            tag: "run-abc:42",
            data: { depth: 20 },
          },
        ],
      },
      "{}",
    );

    expect(result).toEqual({
      ok: false,
      reason: "not-ready",
      statusCode: 50000,
      statusMessage: "Internal Error.",
    });
    expect(mocks.recordFailedResult).toHaveBeenCalledWith(
      expect.objectContaining({
        measurement: expect.objectContaining({
          status: "failed",
          errorCode: "provider_error",
        }),
      }),
    );
    expect(mocks.recordMeasuredResult).not.toHaveBeenCalled();
  });
});

describe("importVolumeResult", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.insert.mockReturnValue(insertChain());
  });

  it("upserts keyword_search_volume rows and reports counts", async () => {
    const { importVolumeResult } = await import("../import");

    const payload = {
      tasks: [
        {
          id: "vol-task",
          data: { location_code: 2276, language_code: "de" },
          result: [
            {
              keyword: "seo tool",
              search_volume: 100,
            },
          ],
        },
      ],
    };

    const result = await importVolumeResult(payload);

    // RE-RECORDED (spec 3.3): the result gained `skipped`. Rows dropped for a
    // missing location/language used to leave only a console.warn, so a
    // payload where every row was unusable returned `upserted: 0` and
    // reported success — indistinguishable from a keyword with no data.
    expect(result).toEqual({ rows: 1, upserted: 1, skipped: 0 });
    expect(mocks.db.insert).toHaveBeenCalledTimes(1);
  });
});

describe("recoverSerpTasksByProviderId", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.db.insert.mockReturnValue(insertChain());
    mocks.db.update.mockReturnValue(updateChain());
    mocks.db.select.mockReturnValue(selectChain([]));
  });

  it("imports each id independently, reporting per-id success", async () => {
    mocks_fetchSerpTaskResult.mockResolvedValueOnce(
      buildSerpPayload({ tag: "run-abc:42" }),
    );
    mocks_fetchSerpTaskResult.mockResolvedValueOnce(
      buildSerpPayload({ tag: "run-abc:43" }),
    );

    const { recoverSerpTasksByProviderId } = await import("../import");
    const results = await recoverSerpTasksByProviderId(["task-1", "task-2"]);

    expect(mocks_fetchSerpTaskResult).toHaveBeenCalledWith("task-1");
    expect(mocks_fetchSerpTaskResult).toHaveBeenCalledWith("task-2");
    expect(results).toEqual([
      { taskId: "task-1", ok: true, serpKeywordId: 42 },
      { taskId: "task-2", ok: true, serpKeywordId: 43 },
    ]);
  });

  it("isolates a failure on one id — continues to the next and reports the error", async () => {
    mocks_fetchSerpTaskResult.mockRejectedValueOnce(new Error("HTTP 404"));
    mocks_fetchSerpTaskResult.mockResolvedValueOnce(
      buildSerpPayload({ tag: "run-abc:42" }),
    );

    const { recoverSerpTasksByProviderId } = await import("../import");
    const results = await recoverSerpTasksByProviderId(["bad-id", "good-id"]);

    expect(results).toEqual([
      { taskId: "bad-id", ok: false, error: "HTTP 404" },
      { taskId: "good-id", ok: true, serpKeywordId: 42 },
    ]);
  });

  it("reports foreign-task for an id Rankheld never posted", async () => {
    mocks_fetchSerpTaskResult.mockResolvedValueOnce(
      buildSerpPayload({ tag: "babybauchshooting jena|DE|2026-11-29" }),
    );

    const { recoverSerpTasksByProviderId } = await import("../import");
    const results = await recoverSerpTasksByProviderId(["task-1"]);

    expect(results).toEqual([
      { taskId: "task-1", ok: false, error: "foreign-task" },
    ]);
    expect(mocks.recordMeasuredResult).not.toHaveBeenCalled();
    expect(mocks.storageSetItem).not.toHaveBeenCalled();
  });

  it("reports unresolved-tag as a non-throwing failure", async () => {
    mocks.db.select.mockReturnValueOnce(loggedTask());
    mocks_fetchSerpTaskResult.mockResolvedValueOnce(
      buildSerpPayload({ tag: "run-abc:not-a-number" }),
    );

    const { recoverSerpTasksByProviderId } = await import("../import");
    const results = await recoverSerpTasksByProviderId(["task-1"]);

    expect(results).toEqual([
      { taskId: "task-1", ok: false, error: "unresolved-tag" },
    ]);
  });

  it("caps input at 50 ids, ignoring the rest", async () => {
    mocks_fetchSerpTaskResult.mockResolvedValue(
      buildSerpPayload({ tag: "run-abc:1" }),
    );

    const { recoverSerpTasksByProviderId } = await import("../import");
    const ids = Array.from({ length: 60 }, (_, i) => `task-${i}`);
    const results = await recoverSerpTasksByProviderId(ids);

    expect(results).toHaveLength(50);
    expect(mocks_fetchSerpTaskResult).toHaveBeenCalledTimes(50);
  });

  it("rejects a task that isn't done yet (status_code != 20000) without writing anything", async () => {
    mocks_fetchSerpTaskResult.mockResolvedValueOnce({
      tasks: [
        {
          id: "x",
          status_code: 40602,
          status_message: "Task In Queue.",
          tag: "run:1",
        },
      ],
    });

    const { recoverSerpTasksByProviderId } = await import("../import");
    const results = await recoverSerpTasksByProviderId(["x"]);

    // RE-RECORDED (spec 3.3): a not-ready task is now flagged as such. It is
    // neither a recovery nor a failure -- the task exists and DataForSEO will
    // have it shortly -- and reporting it as a bare `ok: false` made both the
    // success and the failure count wrong.
    expect(results).toEqual([
      {
        taskId: "x",
        notReady: true,
        ok: false,
        error: expect.stringContaining("Task In Queue"),
      },
    ]);
    expect(mocks.db.insert).not.toHaveBeenCalled();
    expect(mocks.db.update).not.toHaveBeenCalled();
  });

  it("dedupes a repeated id — one fetch call, one result entry", async () => {
    mocks_fetchSerpTaskResult.mockResolvedValueOnce(
      buildSerpPayload({ tag: "run-abc:42" }),
    );

    const { recoverSerpTasksByProviderId } = await import("../import");
    const results = await recoverSerpTasksByProviderId([
      "task-1",
      "task-1",
      "task-1",
    ]);

    expect(mocks_fetchSerpTaskResult).toHaveBeenCalledTimes(1);
    expect(results).toEqual([
      { taskId: "task-1", ok: true, serpKeywordId: 42 },
    ]);
  });
});
