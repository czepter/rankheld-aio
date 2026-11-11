import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import {
  serpKeywords,
  serpMeasurementChains,
  serpMeasurementQueries,
  serpMeasurements,
  serpRankings,
  serpTaskLog,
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
 * The "be sure" chain against a real Postgres. Not run during implementation
 * (no database there); run with TEST_DATABASE_URL.
 *
 * Stubbed: the DataForSEO provider (the only network boundary), Redis and raw
 * storage. The chain is driven without the UI, through the service that sets
 * the measure mode (spec 8, condition B2).
 */

const START = new Date("2026-11-10T04:00:00.000Z");
const at = (minutes: number) => new Date(START.getTime() + minutes * 60_000);

const redisMocks = vi.hoisted(() => ({
  set: vi.fn(async () => "OK"),
  del: vi.fn(async () => 1),
  get: vi.fn(async () => null),
  publish: vi.fn(async () => 1),
}));

const provider = vi.hoisted(() => ({
  taskCounter: 0,
  enqueue: vi.fn(),
  fetchSerpTaskResult: vi.fn(async (_id: string): Promise<unknown> => ({})),
  fetchReadySerpTasks: vi.fn(async () => [] as { id: string; tag: string }[]),
  fetchReadyVolumeTasks: vi.fn(async () => [] as { id: string; tag: string }[]),
  resolveGotoUrls: vi.fn(async () => new Map()),
}));

const forced = vi.hoisted(() => ({ failClearPayloads: false }));

vi.mock("ioredis", () => ({
  Redis: vi.fn(function () {
    return redisMocks;
  }),
}));
vi.mock("#server/workers/lib/serp/dataforseo", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("#server/workers/lib/serp/dataforseo")
    >();
  return {
    ...actual,
    DataForSeoSerpProvider: vi.fn(function () {
      return provider;
    }),
  };
});
vi.mock("#server/infra/serp-raw-storage", () => ({
  getSerpRawStorage: () => ({ setItem: vi.fn(async () => undefined) }),
}));
vi.mock(
  "#server/repositories/serp-measurement-query.repo",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("#server/repositories/serp-measurement-query.repo")
      >();
    return {
      ...actual,
      clearPayloads: vi.fn(
        async (...args: Parameters<typeof actual.clearPayloads>) => {
          if (forced.failClearPayloads) throw new Error("forced failure");
          return actual.clearPayloads(...args);
        },
      ),
    };
  },
);

const { enqueueSerpTasks } = await import("../enqueue");
const { importSerpResult } = await import("../import");
const { advanceDueChains } = await import("../measure-chain-tick");
const { reconcileSerpTasks } = await import("../reconcile");
const { updateTrackedKeyword, bulkUpdateTrackedKeywordMeasureMode } =
  await import("../writes");

const DOMAIN = "own.example";

const otherItem = (rank: number) => ({
  type: "organic",
  rank_group: rank,
  url: `https://other${rank}.example/`,
  domain: `other${rank}.example`,
  title: `Other ${rank}`,
});

function payload(taskId: string, tag: string, rank: number | null) {
  return {
    tasks: [
      {
        id: taskId,
        tag,
        status_code: 20000,
        status_message: "Ok.",
        cost: 0.002,
        data: { keyword: "seo tool", depth: 20 },
        result: [
          {
            datetime: "2026-11-10 04:10:00 +00:00",
            // Every rank above the own one is filled by another domain: a lone
            // item on page 2 is a hole on page 1, which the import classifies
            // as `failed` (inferFailedPages), not as a usable `ok` result.
            items:
              rank === null
                ? [otherItem(1)]
                : [
                    ...Array.from({ length: rank - 1 }, (_, i) =>
                      otherItem(i + 1),
                    ),
                    {
                      type: "organic",
                      rank_group: rank,
                      url: `https://${DOMAIN}/`,
                      domain: DOMAIN,
                      title: "Own",
                    },
                  ],
          },
        ],
      },
    ],
  };
}

async function deliver(seq: number, rank: number | null) {
  const [query] = await db
    .select()
    .from(serpMeasurementQueries)
    .where(eq(serpMeasurementQueries.seq, seq));
  const body = payload(
    query!.providerTaskId!,
    `run:${unitId}:mq${query!.id}`,
    rank,
  );
  return importSerpResult(body, JSON.stringify(body));
}

async function tick(minutes: number) {
  vi.setSystemTime(at(minutes));
  return advanceDueChains();
}

const chainRow = async () =>
  (await db.select().from(serpMeasurementChains))[0]!;
const dayRows = async () => ({
  rankings: await db.select().from(serpRankings),
  measurements: await db.select().from(serpMeasurements),
});
const costEvents = async () =>
  (await db.select().from(workerTaskEvents)).filter(
    (row) => row.taskName === "serp-fetch",
  );

let unitId: number;
let projectId: number;
let trackedCuid: string;

describeIntegration("be sure measurement chain", () => {
  beforeEach(async () => {
    await truncateAll();
    vi.useFakeTimers({ now: START, toFake: ["Date"] });
    forced.failClearPayloads = false;
    provider.taskCounter = 0;
    provider.enqueue.mockReset();
    provider.enqueue.mockImplementation(async (inputs: unknown[]) =>
      inputs.map(() => ({ providerTaskId: `task-${++provider.taskCounter}` })),
    );
    // B1 gives these an answering implementation. Without the reset every
    // later tick and reconcile sweep would "deliver" each open query at rank 5.
    provider.fetchSerpTaskResult.mockReset();
    provider.fetchSerpTaskResult.mockImplementation(async () => ({}));
    provider.fetchReadySerpTasks.mockReset();
    provider.fetchReadySerpTasks.mockImplementation(async () => []);

    const user = await makeUser();
    const project = await makeProject({
      userId: user.id,
      rootUrl: `https://${DOMAIN}`,
    });
    projectId = project.id;
    const unit = await makeSerpKeyword({
      keyword: "seo tool",
      normalizedKeyword: "seo tool",
      fetchFrequency: "high",
    });
    unitId = unit.id;
    const tracked = await makeTrackedKeyword({
      projectId,
      serpKeywordId: unitId,
      keyword: "seo tool",
      normalizedKeyword: "seo tool",
      fetchFrequency: "high",
    });
    trackedCuid = tracked.cuid;
    await updateTrackedKeyword(projectId, trackedCuid, {
      measureMode: "be_sure",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(async () => {
    await truncateAll();
  });

  it("agrees after two queries and writes exactly one measurement from one of them", async () => {
    await enqueueSerpTasks();
    expect((await chainRow()).state).toBe("collecting");
    expect(await db.select().from(serpTaskLog)).toHaveLength(1); // B3

    await deliver(1, 5);
    expect(await dayRows()).toEqual({ rankings: [], measurements: [] });

    await tick(25);
    expect(await db.select().from(serpTaskLog)).toHaveLength(2); // B3
    await deliver(2, 6);

    const chain = await chainRow();
    expect(chain).toMatchObject({
      state: "finalized",
      outcome: "agreed",
      stopReason: "completed",
      finalSeq: 1,
    });
    const { rankings, measurements } = await dayRows();
    expect(rankings).toHaveLength(1);
    expect(measurements).toHaveLength(1);
    expect(rankings[0]!.providerTaskId).toBe("task-1");
    expect(measurements[0]!.providerTaskId).toBe("task-1");
    expect(measurements[0]!.date).toBe("2026-11-10");
    expect(measurements[0]!.startedAt).toEqual(START);

    const queries = await db.select().from(serpMeasurementQueries);
    expect(queries.every((query) => query.payload === null)).toBe(true);
  });

  it("B1: delivery by postback, a repeated postback and tasks_ready counts the cost once", async () => {
    await enqueueSerpTasks();
    await deliver(1, 5);
    await deliver(1, 5);
    provider.fetchReadySerpTasks.mockResolvedValueOnce([
      { id: "task-1", tag: "" },
    ]);
    provider.fetchSerpTaskResult.mockImplementation(async (taskId: string) => {
      const [query] = await db
        .select()
        .from(serpMeasurementQueries)
        .where(eq(serpMeasurementQueries.providerTaskId, taskId));
      return payload(taskId, `run:${unitId}:mq${query!.id}`, 5);
    });
    await reconcileSerpTasks();

    expect(await costEvents()).toHaveLength(1);
    expect((await costEvents())[0]!.summary).toMatchObject({ cost: 0.002 });
  });

  it("takes the median of three disagreeing queries", async () => {
    await enqueueSerpTasks();
    await deliver(1, 5);
    await tick(25);
    await deliver(2, 11);
    await tick(50);
    await deliver(3, 20);

    expect(await chainRow()).toMatchObject({
      outcome: "median",
      finalSeq: 2,
    });
    expect((await dayRows()).rankings[0]!.providerTaskId).toBe("task-2");
    expect(provider.enqueue).toHaveBeenCalledTimes(3);
  });

  it("closes at the deadline with an open query and unblocks the next enqueue", async () => {
    await enqueueSerpTasks();
    await deliver(1, 5);
    await tick(25);
    await deliver(2, 15);
    await tick(50); // query 3 goes out and never comes back
    await tick(115);

    expect(await chainRow()).toMatchObject({
      state: "finalized",
      outcome: "unresolved",
      stopReason: "deadline",
      finalSeq: 1,
    });
    const openRows = await db
      .select()
      .from(serpTaskLog)
      .where(eq(serpTaskLog.providerTaskId, "task-3"));
    expect(openRows[0]!.abandonedAt).not.toBeNull();

    // a late answer changes neither ranking nor measurement
    const before = await dayRows();
    await deliver(3, 1);
    expect(await dayRows()).toEqual(before);
    expect(
      (
        await db
          .select()
          .from(serpMeasurementQueries)
          .where(eq(serpMeasurementQueries.seq, 3))
      )[0]!.positions,
    ).toEqual({ [DOMAIN]: 1 });
  });

  it("ends within two hours with a running worker even if nothing arrives", async () => {
    await enqueueSerpTasks();
    for (let minute = 5; minute <= 120; minute += 5) await tick(minute);

    const chain = await chainRow();
    expect(chain.state).toBe("finalized");
    expect(chain.finalizedAt!.getTime()).toBeLessThanOrEqual(at(120).getTime());
    expect(provider.enqueue.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it("writes nothing when the closing transaction fails", async () => {
    await enqueueSerpTasks();
    await deliver(1, 5);
    await tick(25);
    forced.failClearPayloads = true;
    await expect(deliver(2, 5)).rejects.toThrow("forced failure");

    expect(await dayRows()).toEqual({ rankings: [], measurements: [] });
    expect((await chainRow()).state).toBe("collecting");
  });

  it("finishes with what it has once the mode is switched off", async () => {
    await enqueueSerpTasks();
    await deliver(1, 5);
    await bulkUpdateTrackedKeywordMeasureMode(projectId, [trackedCuid], "once");
    await tick(25);

    expect(await chainRow()).toMatchObject({
      outcome: "single",
      stopReason: "mode_changed",
    });
    expect(provider.enqueue).toHaveBeenCalledTimes(1);
  });

  it("finishes with what it has once the last tracking is paused, and sends nothing more", async () => {
    await enqueueSerpTasks();
    await deliver(1, 5);
    await updateTrackedKeyword(projectId, trackedCuid, { active: false });
    await tick(25);

    expect(await chainRow()).toMatchObject({
      outcome: "single",
      stopReason: "mode_changed",
    });
    expect(provider.enqueue).toHaveBeenCalledTimes(1);
  });

  it("closes at the deadline when the last tracking is paused before any answer, without a new query", async () => {
    await enqueueSerpTasks();
    await updateTrackedKeyword(projectId, trackedCuid, { active: false });
    for (let minute = 5; minute <= 120; minute += 5) await tick(minute);

    expect(await chainRow()).toMatchObject({
      state: "finalized",
      stopReason: "deadline",
    });
    expect(provider.enqueue).toHaveBeenCalledTimes(1);
  });

  it("does not start a chain for a unit whose tracking is paused", async () => {
    await updateTrackedKeyword(projectId, trackedCuid, { active: false });
    const result = await enqueueSerpTasks();

    expect(result.enqueued).toBe(0);
    expect(provider.enqueue).not.toHaveBeenCalled();
  });

  it("skips a unit that already has a chain today", async () => {
    await enqueueSerpTasks();
    const second = await enqueueSerpTasks([unitId]);

    expect(second.enqueued).toBe(0);
    expect(provider.enqueue).toHaveBeenCalledTimes(1);
  });

  it("discards a result whose keyword was deleted meanwhile", async () => {
    await enqueueSerpTasks();
    const [query] = await db.select().from(serpMeasurementQueries);
    await db.delete(serpKeywords).where(eq(serpKeywords.id, unitId));
    const body = payload("task-1", `run:${unitId}:mq${query!.id}`, 5);

    await expect(
      importSerpResult(body, JSON.stringify(body)),
    ).resolves.toMatchObject({ ok: true });
    expect(await dayRows()).toEqual({ rankings: [], measurements: [] });
  });

  it("B3: sweep 3 gives up on a chain query without writing its timeout row", async () => {
    await enqueueSerpTasks();
    // enqueued_at comes from the database clock (defaultNow), not the faked
    // Date. Pin it to START so "four days later" is four days after it,
    // whatever day the suite runs on.
    await db
      .update(serpTaskLog)
      .set({ enqueuedAt: START })
      .where(eq(serpTaskLog.providerTaskId, "task-1"));
    vi.setSystemTime(new Date(START.getTime() + 4 * 24 * 3_600_000));
    await reconcileSerpTasks();

    // Sweep 4 may still add its "measurement did not happen" placeholder for
    // the day (provider_task_id null); sweep 3's own timeout row must not exist.
    const timeoutRows = await db
      .select()
      .from(serpMeasurements)
      .where(
        and(
          eq(serpMeasurements.serpKeywordId, unitId),
          eq(serpMeasurements.errorCode, "timeout"),
        ),
      );
    expect(timeoutRows).toEqual([]);
    expect(
      (await db.select().from(serpTaskLog))[0]!.abandonedAt,
    ).not.toBeNull();
  });

  it("leaves units in mode once on the single-query path", async () => {
    await updateTrackedKeyword(projectId, trackedCuid, { measureMode: "once" });
    await enqueueSerpTasks();

    expect(await db.select().from(serpMeasurementChains)).toEqual([]);
    expect(await db.select().from(serpMeasurementQueries)).toEqual([]);
  });
});
