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
}));

vi.mock("#server/db", () => ({ db: mocks.db }));
vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: mocks.recordWorkerTaskEvent,
}));
vi.mock("#server/services/events/project-events", () => ({
  publishProjectEvent: mocks.publishProjectEvent,
  createSerpMeasurementCompleteEvent: mocks.createSerpMeasurementCompleteEvent,
}));
// Was `vi.stubGlobal("useStorage", ...)`: raw payloads went through the Nitro
// `useStorage` auto-import, which only exists in the server process, so the
// worker silently stored nothing. import.ts now imports a real client from
// server/infra/serp-raw-storage.ts, which is a normal module boundary.
vi.mock("#server/infra/serp-raw-storage", () => ({
  getSerpRawStorage: () => ({ setItem: mocks.storageSetItem }),
}));

const mocks_fetchSerpTaskResult = vi.fn();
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

function buildSerpPayload(overrides: { tag?: string } = {}) {
  return {
    tasks: [
      {
        id: "task-123",
        tag: overrides.tag ?? "run-abc:42",
        cost: 0.006,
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
    // insert called for serp_rankings, update called for serp_keywords AND serp_task_log
    expect(mocks.db.insert).toHaveBeenCalledTimes(1);
    expect(mocks.db.update).toHaveBeenCalledTimes(2);
    // tag resolved to an id — no unit lookup, only the project fan-out select
    expect(mocks.db.select).toHaveBeenCalledTimes(1);
  });

  it("resolves by unit key when the tag is unparseable but the keyword unit exists", async () => {
    // First select = unit lookup (found id 77); second = project fan-out (none).
    mocks.db.select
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
    expect(mocks.db.insert).toHaveBeenCalledTimes(1);
  });

  it("returns unresolved-tag when the tag is bad AND no matching unit exists", async () => {
    mocks.db.select.mockReturnValue(selectChain([])); // unit lookup finds nothing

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
    expect(mocks.db.insert).not.toHaveBeenCalled();
    expect(mocks.db.update).not.toHaveBeenCalled();
  });

  it("dates the ranking by the payload's crawl datetime, not the import day", async () => {
    const chain = insertChain();
    mocks.db.insert.mockReturnValue(chain);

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

    expect(chain.values).toHaveBeenCalledWith(
      expect.objectContaining({ date: "2026-07-23" }),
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
    const { importSerpResult } = await import("../import");

    const result = await importSerpResult(
      buildSerpPayload({ tag: "run-abc:not-a-number" }),
      "{}",
    );

    expect(result).toEqual({ ok: false, reason: "unresolved-tag" });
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
    const chain = insertChain();
    mocks.db.insert.mockReturnValue(chain);

    const { importSerpResult } = await import("../import");
    const result = await importSerpResult(buildSerpPayload(), "{}");

    expect(result).toEqual({ ok: true, serpKeywordId: 42 });
    expect(chain.values).toHaveBeenCalledWith(
      expect.objectContaining({ rawStorageKey: null }),
    );
  });

  it("records the storage key on the ranking row when the write succeeds", async () => {
    const chain = insertChain();
    mocks.db.insert.mockReturnValue(chain);

    const { importSerpResult } = await import("../import");
    const result = await importSerpResult(buildSerpPayload(), "{}");

    expect(result).toEqual({ ok: true, serpKeywordId: 42 });
    expect(mocks.storageSetItem).toHaveBeenCalledWith(
      expect.stringMatching(/^42\/\d{4}-\d{2}-\d{2}\/.+\.json$/),
      "{}",
    );
    expect(chain.values).toHaveBeenCalledWith(
      expect.objectContaining({
        rawStorageKey: expect.stringMatching(
          /^42\/\d{4}-\d{2}-\d{2}\/.+\.json$/,
        ),
      }),
    );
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

  it("reports unresolved-tag as a non-throwing failure", async () => {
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
