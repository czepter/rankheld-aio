import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  keywordSearchVolume,
  serpRankings,
  serpTaskLog,
  syncEvents,
  workerTaskEvents,
} from "#server/db/schema.postgres";
import { describeIntegration, truncateAll } from "#server/test/harness";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";

/**
 * CHARACTERIZATION TEST — pins current observable behaviour of
 * processSerpReconcile before it is rewired onto the service layer. Do not
 * "fix" anything found here; a bug pinned as-is is reported separately for
 * a sanctioned re-record.
 *
 * ---------------------------------------------------------------------
 * What is stubbed, and why
 * ---------------------------------------------------------------------
 * 1. "../../lib/serp/dataforseo" — the ONLY network boundary. The whole
 *    module is replaced with a `DataForSeoSerpProvider` `vi.fn()` class
 *    exposing `fetchReadySerpTasks`/`fetchSerpTaskResult`/
 *    `fetchReadyVolumeTasks`/`fetchVolumeTaskResult`, each a `vi.fn()`
 *    configured per test. `fetchReadySerpTasks`/`fetchReadyVolumeTasks`
 *    resolve `{ id: string; tag: string }[]` (a tasks_ready row);
 *    `fetchSerpTaskResult`/`fetchVolumeTaskResult` resolve the raw
 *    task_get JSON body (`{ tasks: [{ id, tag, status_code,
 *    status_message, cost, data, result }] }`).
 *
 * 2. "ioredis" — module-wide shared mock (`redisMocks`), identical
 *    rationale to the gsc characterization tests: `#server/services/events/project-events`
 *    (publishProjectEvent, real, not mocked) and
 *    `#server/services/observability/worker-task-audit` (recordWorkerTaskEvent, real, not
 *    mocked) each construct their own `new Redis()` at module load; both
 *    resolve to this same mock object.
 *
 * 3. `#server/infra/serp-raw-storage` — module-mocked. `setItem` is a
 *    `vi.fn()` resolving `undefined`; tests assert on the storage KEY it
 *    was called with, not on any persisted content.
 *
 *    RE-RECORDED 2026-08-02 (sanctioned). This was previously
 *    `vi.stubGlobal("useStorage", ...)`, and the note here said there was
 *    "no lighter boundary to stub it at". That was true of the old design
 *    and was itself the bug: `importSerpResult` reached storage through the
 *    Nitro `useStorage` auto-import, which does not exist in the worker
 *    bundle, so under the real runtime `resolveRawStorage()` returned null
 *    and every reconcile-imported payload was dropped with
 *    `rawStorageKey: null`. Production had 11 serp_rankings rows and 0 raw
 *    keys. Storage is now a real client in server/infra that both entry
 *    points import, so a normal module mock is the boundary, and the
 *    behaviour pinned below — the worker persisting the payload and
 *    recording its key — is what the fix delivers.
 *
 * `#server/services/serp/import.ts` (importSerpResult/importVolumeResult)
 * and `#server/services/observability/worker-task-audit.ts` (recordWorkerTaskEvent) are
 * deliberately NOT mocked — same rationale as the gsc suite: this is what
 * lets the test assert on rows actually read back from the database
 * (serp_rankings, keyword_search_volume, serp_task_log, sync_events,
 * worker_task_events) instead of a mock's call args.
 *
 * Clock: `vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] })`. The
 * stale/give-up sweeps compute `new Date(Date.now() - <threshold>)`
 * cutoffs directly off the pinned instant. TZ=UTC.
 */

const FIXED_NOW = new Date("2026-07-15T12:00:00.000Z");

const redisMocks = vi.hoisted(() => ({
  set: vi.fn(async () => "OK"),
  del: vi.fn(async () => 1),
  get: vi.fn(async () => null),
  publish: vi.fn(async () => 1),
}));

const providerMocks = vi.hoisted(() => ({
  fetchReadySerpTasks: vi.fn(async () => [] as { id: string; tag: string }[]),
  fetchSerpTaskResult: vi.fn(async (_id: string) => ({}) as unknown),
  fetchReadyVolumeTasks: vi.fn(async () => [] as { id: string; tag: string }[]),
  fetchVolumeTaskResult: vi.fn(async (_id: string) => ({}) as unknown),
}));

const storageSetItemMock = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("ioredis", () => ({
  // A `function`, not an arrow: production code calls `new Redis(...)`, and
  // vitest 4 invokes the mock implementation with `new` directly. Arrow
  // functions have no [[Construct]], so an arrow throws "is not a constructor".
  Redis: vi.fn(function () {
    return redisMocks;
  }),
}));

vi.mock("../../lib/serp/dataforseo", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../lib/serp/dataforseo")>();
  return {
    ...actual,
    // A `function`, not an arrow: production code calls
    // `new DataForSeoSerpProvider(...)`, and vitest 4 invokes the mock
    // implementation with `new` directly. Arrow functions have no
    // [[Construct]], so an arrow throws "is not a constructor".
    DataForSeoSerpProvider: vi.fn(function () {
      return providerMocks;
    }),
  };
});

vi.mock("#server/infra/serp-raw-storage", () => ({
  getSerpRawStorage: () => ({ setItem: storageSetItemMock }),
}));

const { processSerpReconcile } = await import("../serp-reconcile");

function serpPayload(opts: {
  id: string;
  tag: string;
  statusCode?: number;
  statusMessage?: string;
  cost?: number;
  datetime?: string;
  rank?: number;
  url?: string;
  domain?: string;
}) {
  return {
    tasks: [
      {
        id: opts.id,
        tag: opts.tag,
        status_code: opts.statusCode ?? 20000,
        status_message: opts.statusMessage ?? "Ok.",
        cost: opts.cost ?? 0.006,
        // One result, asked for one page: a complete list. Without an echoed
        // depth the instance depth applies, and a one-result list would be a
        // short list (RANKH-115).
        data: { depth: 10 },
        result: [
          {
            datetime: opts.datetime ?? "2026-07-14 09:00:00 +00:00",
            items: [
              {
                type: "organic",
                rank_group: opts.rank ?? 1,
                url: opts.url ?? "https://example.com/seo",
                domain: opts.domain ?? "example.com",
                title: "Example SEO",
              },
            ],
          },
        ],
      },
    ],
  };
}

function volumePayload(opts: {
  id: string;
  tag?: string;
  statusCode?: number;
  keyword?: string;
  searchVolume?: number;
}) {
  return {
    tasks: [
      {
        id: opts.id,
        tag: opts.tag ?? "",
        status_code: opts.statusCode ?? 20000,
        status_message: "Ok.",
        data: { location_code: 2276, language_code: "de" },
        result:
          opts.statusCode !== undefined && opts.statusCode !== 20000
            ? undefined
            : [
                {
                  keyword: opts.keyword ?? "seo tool",
                  search_volume: opts.searchVolume ?? 100,
                },
              ],
      },
    ],
  };
}

describeIntegration("processSerpReconcile", () => {
  const testUserId = "test-user-serp-reconcile";
  let projectId: number;

  beforeEach(async () => {
    await truncateAll();
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    redisMocks.set.mockClear();
    redisMocks.del.mockClear();
    redisMocks.get.mockClear();
    redisMocks.publish.mockClear();
    providerMocks.fetchReadySerpTasks.mockReset().mockResolvedValue([]);
    providerMocks.fetchSerpTaskResult.mockReset();
    providerMocks.fetchReadyVolumeTasks.mockReset().mockResolvedValue([]);
    providerMocks.fetchVolumeTaskResult.mockReset();
    storageSetItemMock.mockClear();

    const user = await makeUser({
      id: testUserId,
      email: "serp-reconcile@example.com",
    });
    const project = await makeProject({
      userId: user.id,
      cuid: "test-serp-reconcile-project",
    });
    projectId = project.id;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await truncateAll();
  });

  it("sweep 1a: imports every ready SERP task — writes serp_rankings, stamps last_measured_at, marks the matching serp_task_log row retrieved, fans out sync_events + Redis publish per tracking project, and records a worker_task_events success row", async () => {
    const unit = await makeSerpKeyword({
      keyword: "seo tool",
      normalizedKeyword: "seo tool",
    });
    await makeTrackedKeyword({
      projectId,
      serpKeywordId: unit.id,
      keyword: "seo tool",
      normalizedKeyword: "seo tool",
    });
    await db.insert(serpTaskLog).values({
      serpKeywordId: unit.id,
      providerTaskId: "task-ready-1",
      enqueuedAt: new Date(FIXED_NOW.getTime() - 60_000),
    });
    providerMocks.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "task-ready-1", tag: `run-a:${unit.id}` },
    ]);
    providerMocks.fetchSerpTaskResult.mockResolvedValueOnce(
      serpPayload({
        id: "task-ready-1",
        tag: `run-a:${unit.id}`,
        datetime: "2026-07-14 09:00:00 +00:00",
      }),
    );

    const result = await processSerpReconcile({ data: {} });

    expect(result).toEqual({
      tasksReadySerp: 1,
      tasksReadyVolume: 0,
      staleDirect: 0,
      abandoned: 0,
      failures: 0,
      foreignSkipped: 0,
      previewImported: 0,
      previewStale: 0,
      previewAbandoned: 0,
      missingFilled: 0,
      stampsCleared: 0,
    });

    const rankings = await db
      .select()
      .from(serpRankings)
      .where(eq(serpRankings.serpKeywordId, unit.id));
    expect(rankings).toEqual([
      expect.objectContaining({
        date: "2026-07-14", // taken from the payload's `datetime`, not the import day
        resultCount: 1,
        providerTaskId: "task-ready-1",
      }),
    ]);
    expect(storageSetItemMock).toHaveBeenCalledWith(
      `${unit.id}/2026-07-14/task-ready-1.json`,
      expect.any(String),
    );

    const logRows = await db
      .select()
      .from(serpTaskLog)
      .where(eq(serpTaskLog.serpKeywordId, unit.id));
    expect(logRows[0]!.retrievedAt).not.toBeNull();

    const events = await db
      .select()
      .from(syncEvents)
      .where(eq(syncEvents.projectId, projectId));
    const completeEvent = events.find(
      (e) => e.type === "serp-measurement-complete",
    );
    expect(completeEvent).toBeDefined();
    expect(completeEvent!.metadata).toEqual(
      expect.objectContaining({ serp_keyword_id: unit.id, date: "2026-07-14" }),
    );
    expect(redisMocks.publish).toHaveBeenCalledWith(
      `projects:${projectId}:events`,
      expect.stringContaining("serp-measurement-complete"),
    );

    const auditRows = await db
      .select()
      .from(workerTaskEvents)
      .where(eq(workerTaskEvents.taskName, "serp-fetch"));
    expect(auditRows).toEqual([
      expect.objectContaining({ eventType: "completed", status: "success" }),
    ]);
  });

  it("(pinned as-is) sweep 1a: a NOT-READY status_code from tasks_ready is silently dropped — not counted as success AND not counted as a failure", async () => {
    const unit = await makeSerpKeyword({
      keyword: "not ready kw",
      normalizedKeyword: "not ready kw",
    });
    providerMocks.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "task-not-ready", tag: `run-a:${unit.id}` },
    ]);
    providerMocks.fetchSerpTaskResult.mockResolvedValueOnce(
      serpPayload({
        id: "task-not-ready",
        tag: `run-a:${unit.id}`,
        statusCode: 40602,
        statusMessage: "Task In Queue.",
      }),
    );

    const result = await processSerpReconcile({ data: {} });

    expect(result.tasksReadySerp).toBe(0);
    expect(result.failures).toBe(0); // the status guard returns ok:false without throwing
    const rankings = await db
      .select()
      .from(serpRankings)
      .where(eq(serpRankings.serpKeywordId, unit.id));
    expect(rankings).toHaveLength(0);
  });

  it("(pinned as-is) sweep 1b: volume tasks_ready is counted unconditionally — importVolumeResult has NO status_code guard, unlike importSerpResult", async () => {
    providerMocks.fetchReadyVolumeTasks.mockResolvedValueOnce([
      { id: "vol-not-ready", tag: "" },
    ]);
    providerMocks.fetchVolumeTaskResult.mockResolvedValueOnce(
      volumePayload({ id: "vol-not-ready", statusCode: 40602 }),
    );

    const result = await processSerpReconcile({ data: {} });

    // Counted as "ready" even though the task never actually completed —
    // importVolumeResult just parses whatever `result` rows are present
    // (none here) and reports rows:0. No status_code is ever inspected.
    expect(result.tasksReadyVolume).toBe(1);
    expect(result.failures).toBe(0);
    const rows = await db.select().from(keywordSearchVolume);
    expect(rows).toHaveLength(0);
  });

  it("sweep 1b: a genuinely ready volume task upserts keyword_search_volume and is counted", async () => {
    providerMocks.fetchReadyVolumeTasks.mockResolvedValueOnce([
      { id: "vol-ready", tag: "" },
    ]);
    providerMocks.fetchVolumeTaskResult.mockResolvedValueOnce(
      volumePayload({
        id: "vol-ready",
        keyword: "seo tool",
        searchVolume: 250,
      }),
    );

    const result = await processSerpReconcile({ data: {} });

    expect(result.tasksReadyVolume).toBe(1);
    const rows = await db.select().from(keywordSearchVolume);
    expect(rows).toEqual([
      expect.objectContaining({
        normalizedKeyword: "seo tool",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 250,
      }),
    ]);
  });

  it("per-task try/catch: a fetchSerpTaskResult failure on one ready SERP task does not stop the sweep, and is logged to worker_task_events + counted in `failures`", async () => {
    const unit = await makeSerpKeyword({
      keyword: "good kw",
      normalizedKeyword: "good kw",
    });
    providerMocks.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "bad", tag: "run:1" },
      { id: "good", tag: `run:${unit.id}` },
    ]);
    providerMocks.fetchSerpTaskResult.mockImplementationOnce(async () => {
      throw new Error("DataForSEO 500");
    });
    providerMocks.fetchSerpTaskResult.mockResolvedValueOnce(
      serpPayload({ id: "good", tag: `run:${unit.id}` }),
    );

    const result = await processSerpReconcile({ data: {} });

    expect(result.tasksReadySerp).toBe(1);
    expect(result.failures).toBe(1);
    const auditRows = await db
      .select()
      .from(workerTaskEvents)
      .where(eq(workerTaskEvents.taskName, "serp-reconcile-tasks-ready"));
    expect(auditRows).toEqual([
      expect.objectContaining({
        status: "failure",
        errorMessage: "DataForSEO 500",
      }),
    ]);
  });

  it("(NOT caught) fetchReadySerpTasks() itself throwing aborts the WHOLE job unhandled — unlike a per-task fetchSerpTaskResult failure, there is no try/catch around this call", async () => {
    providerMocks.fetchReadySerpTasks.mockRejectedValueOnce(
      new Error("tasks_ready endpoint down"),
    );

    await expect(processSerpReconcile({ data: {} })).rejects.toThrow(
      "tasks_ready endpoint down",
    );
    // Nothing from later sweeps ran — no worker_task_events row at all.
    const auditRows = await db.select().from(workerTaskEvents);
    expect(auditRows).toHaveLength(0);
  });

  it("sweep 2 stale-window boundary: a row 31 minutes old is swept directly; a row exactly 30 minutes old is NOT (strict <)", async () => {
    const staleUnit = await makeSerpKeyword({
      keyword: "stale kw",
      normalizedKeyword: "stale kw",
    });
    const freshUnit = await makeSerpKeyword({
      keyword: "fresh kw",
      normalizedKeyword: "fresh kw",
    });
    await db.insert(serpTaskLog).values([
      {
        serpKeywordId: staleUnit.id,
        providerTaskId: "stale-31min",
        enqueuedAt: new Date(FIXED_NOW.getTime() - 31 * 60 * 1000),
      },
      {
        serpKeywordId: freshUnit.id,
        providerTaskId: "fresh-30min",
        enqueuedAt: new Date(FIXED_NOW.getTime() - 30 * 60 * 1000),
      },
    ]);
    providerMocks.fetchSerpTaskResult.mockImplementation(async (id: string) => {
      if (id === "stale-31min") {
        return serpPayload({ id, tag: `run:${staleUnit.id}` });
      }
      throw new Error(`unexpected fetch for ${id}`);
    });

    const result = await processSerpReconcile({ data: {} });

    expect(result.staleDirect).toBe(1);
    expect(providerMocks.fetchSerpTaskResult).toHaveBeenCalledWith(
      "stale-31min",
    );
    expect(providerMocks.fetchSerpTaskResult).not.toHaveBeenCalledWith(
      "fresh-30min",
    );
    // Neither row is abandoned — both are well inside the 3-day give-up window.
    const rows = await db
      .select()
      .from(serpTaskLog)
      .where(eq(serpTaskLog.providerTaskId, "fresh-30min"));
    expect(rows[0]!.abandonedAt).toBeNull();
  });

  it("give-up boundary: a row exactly 3 days old is abandoned by sweep 3 (NOT swept directly by sweep 2 — the sweep-2 lower bound is strict >); a row 3 days minus 1 minute old is swept directly and left open", async () => {
    const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
    const exactlyGiveUp = await makeSerpKeyword({
      keyword: "exactly 3d",
      normalizedKeyword: "exactly 3d",
    });
    const justInside = await makeSerpKeyword({
      keyword: "just inside 3d",
      normalizedKeyword: "just inside 3d",
    });
    const justOutside = await makeSerpKeyword({
      keyword: "just outside 3d",
      normalizedKeyword: "just outside 3d",
    });
    await db.insert(serpTaskLog).values([
      {
        serpKeywordId: exactlyGiveUp.id,
        providerTaskId: "exactly-3d",
        enqueuedAt: new Date(FIXED_NOW.getTime() - threeDaysMs),
      },
      {
        serpKeywordId: justInside.id,
        providerTaskId: "3d-minus-1min",
        enqueuedAt: new Date(FIXED_NOW.getTime() - threeDaysMs + 60_000),
      },
      {
        serpKeywordId: justOutside.id,
        providerTaskId: "3d-plus-1min",
        enqueuedAt: new Date(FIXED_NOW.getTime() - threeDaysMs - 60_000),
      },
    ]);
    providerMocks.fetchSerpTaskResult.mockImplementation(async (id: string) => {
      if (id === "3d-minus-1min")
        return serpPayload({ id, tag: `run:${justInside.id}` });
      throw new Error(`unexpected fetch for ${id}`);
    });

    const result = await processSerpReconcile({ data: {} });

    expect(result.staleDirect).toBe(1); // only "3d-minus-1min"
    expect(result.abandoned).toBe(2); // "exactly-3d" AND "3d-plus-1min"
    expect(providerMocks.fetchSerpTaskResult).not.toHaveBeenCalledWith(
      "exactly-3d",
    );
    expect(providerMocks.fetchSerpTaskResult).not.toHaveBeenCalledWith(
      "3d-plus-1min",
    );

    const allRows = await db.select().from(serpTaskLog);
    const byTaskId = Object.fromEntries(
      allRows.map((r) => [r.providerTaskId, r]),
    );
    expect(byTaskId["exactly-3d"]!.abandonedAt).not.toBeNull();
    expect(byTaskId["3d-plus-1min"]!.abandonedAt).not.toBeNull();
    expect(byTaskId["3d-minus-1min"]!.abandonedAt).toBeNull();

    const auditRows = await db
      .select()
      .from(workerTaskEvents)
      .where(eq(workerTaskEvents.taskName, "serp-reconcile-give-up"));
    expect(auditRows).toEqual([
      expect.objectContaining({
        status: "failure",
        errorMessage: expect.stringContaining(
          "2 SERP task(s) abandoned after 3d",
        ),
        summary: expect.objectContaining({
          abandonedCount: 2,
          sampleTaskIds: expect.arrayContaining(["exactly-3d", "3d-plus-1min"]),
        }),
      }),
    ]);
  });

  it("give-up sweep excludes rows already retrieved or already abandoned (isNull guards), and emits no alert when nothing crosses the window", async () => {
    const alreadyRetrieved = await makeSerpKeyword({
      keyword: "already retrieved",
      normalizedKeyword: "already retrieved",
    });
    const alreadyAbandoned = await makeSerpKeyword({
      keyword: "already abandoned",
      normalizedKeyword: "already abandoned",
    });
    const oldEnough = new Date(FIXED_NOW.getTime() - 4 * 24 * 60 * 60 * 1000);
    await db.insert(serpTaskLog).values([
      {
        serpKeywordId: alreadyRetrieved.id,
        providerTaskId: "old-but-retrieved",
        enqueuedAt: oldEnough,
        retrievedAt: FIXED_NOW,
      },
      {
        serpKeywordId: alreadyAbandoned.id,
        providerTaskId: "old-but-abandoned",
        enqueuedAt: oldEnough,
        abandonedAt: FIXED_NOW,
      },
    ]);

    const result = await processSerpReconcile({ data: {} });

    expect(result.abandoned).toBe(0);
    const auditRows = await db
      .select()
      .from(workerTaskEvents)
      .where(eq(workerTaskEvents.taskName, "serp-reconcile-give-up"));
    expect(auditRows).toHaveLength(0);
  });

  it("sweep 3 caps the alert's sample task ids at 20 even when more are abandoned", async () => {
    const units = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        makeSerpKeyword({
          keyword: `many ${i}`,
          normalizedKeyword: `many ${i}`,
        }),
      ),
    );
    await db.insert(serpTaskLog).values(
      units.map((u, i) => ({
        serpKeywordId: u.id,
        providerTaskId: `gone-${i}`,
        enqueuedAt: new Date(FIXED_NOW.getTime() - 4 * 24 * 60 * 60 * 1000),
      })),
    );

    const result = await processSerpReconcile({ data: {} });

    expect(result.abandoned).toBe(25);
    const auditRows = await db
      .select()
      .from(workerTaskEvents)
      .where(eq(workerTaskEvents.taskName, "serp-reconcile-give-up"));
    const summary = auditRows[0]!.summary as {
      abandonedCount: number;
      sampleTaskIds: string[];
    };
    expect(summary.abandonedCount).toBe(25);
    expect(summary.sampleTaskIds).toHaveLength(20);
  });
});
