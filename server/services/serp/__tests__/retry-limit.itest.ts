import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";

import { __resetEnvCacheForTests } from "#server/infra/env";
import { __resetSerpRawStorageForTests } from "#server/infra/serp-raw-storage";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as serpTaskLogRepo from "#server/repositories/serp-task-log.repo";
import { SERP_MEASUREMENT_MAX_RETRIES } from "#server/services/serp/constants";
import { importSerpResult } from "#server/services/serp/import";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { DataForSeoSerpProvider } from "#server/workers/lib/serp/dataforseo";
import { processSerpEnqueue } from "#server/workers/processors/serp-enqueue";
import { queues } from "#server/workers/queues";

// The paid chain end to end: an imported answer queues a retry job, the job
// posts a task, the task's answer is imported again. Only the provider is fake.

const DOMAIN = "meinshop.de";
const DATE = "2026-10-05";
/** Stops a runaway chain; far above any legitimate number of tasks. */
const RUNAWAY = 12;

type Answer = "ok-without-own" | "partial" | "empty";

const organic = (rank: number) => ({
  type: "organic",
  rank_group: rank,
  url: `https://other.example/${rank}`,
  domain: "other.example",
  title: "other",
});

/** Depth 30, so a hole at page 2 is a real `partial`. */
const RANKS: Record<Answer, number[]> = {
  "ok-without-own": [1, 11, 21],
  partial: [1, 21],
  empty: [],
};

function payload(taskId: string, serpKeywordId: number, answer: Answer) {
  return {
    tasks: [
      {
        id: taskId,
        status_code: 20000,
        data: { tag: `run:${serpKeywordId}`, depth: 30 },
        result: [
          {
            datetime: `${DATE} 04:10:00 +00:00`,
            items: RANKS[answer].map(organic),
          },
        ],
      },
    ],
  };
}

async function importAnswer(
  taskId: string,
  serpKeywordId: number,
  answer: Answer,
) {
  const body = payload(taskId, serpKeywordId, answer);
  const result = await importSerpResult(body, JSON.stringify(body));
  expect(result.ok).toBe(true);
}

const retryJobs = async (serpKeywordId: number) =>
  (await queues.serpEnqueue.getDelayed()).filter((job) =>
    job.data?.serpKeywordIds?.includes(serpKeywordId),
  );

async function dropRetryJobs(serpKeywordId: number) {
  for (const job of await retryJobs(serpKeywordId)) await job.remove();
}

async function setup() {
  const owner = await makeUser();
  const project = await makeProject({
    userId: owner.id,
    rootUrl: `https://${DOMAIN}/`,
  });
  const unit = await makeSerpKeyword({
    keyword: "laufschuhe",
    normalizedKeyword: "laufschuhe",
  });
  await makeTrackedKeyword({
    projectId: project.id,
    serpKeywordId: unit.id,
    keyword: "laufschuhe",
    normalizedKeyword: "laufschuhe",
  });
  await dropRetryJobs(unit.id);
  return unit.id;
}

/**
 * Run every queued retry and answer the task it posts, until nothing is queued.
 * Returns the number of tasks posted to the provider.
 */
async function drainRetries(serpKeywordId: number, answers: Answer[]) {
  let posted = 0;
  vi.spyOn(DataForSeoSerpProvider.prototype, "enqueue").mockImplementation(
    async (inputs) =>
      inputs.map(() => ({ providerTaskId: `retry-${++posted}` })),
  );
  for (let i = 0; i < RUNAWAY; i += 1) {
    const [job] = await retryJobs(serpKeywordId);
    if (!job) break;
    await job.remove();
    const before = posted;
    await processSerpEnqueue(job);
    if (posted === before) continue;
    await importAnswer(
      `retry-${posted}`,
      serpKeywordId,
      answers[Math.min(posted, answers.length) - 1]!,
    );
  }
  return posted;
}

let storageDir: string;

describeIntegration("SERP retry limit per unit and day", () => {
  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), "serp-retry-limit-"));
    vi.stubEnv("SERP_RAW_STORAGE_PATH", storageDir);
    __resetEnvCacheForTests();
    __resetSerpRawStorageForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    __resetEnvCacheForTests();
    __resetSerpRawStorageForTests();
    await queues.serpEnqueue.close();
    await rm(storageDir, { recursive: true, force: true });
  });

  it.each<[string, Answer]>([
    ["partial", "partial"],
    ["empty", "empty"],
  ])(
    "stops after a miss recheck of an ok day keeps answering %s",
    async (_name, bad) => {
      await withCleanDb(async () => {
        const unit = await setup();
        await makeSerpRanking({
          serpKeywordId: unit,
          date: "2026-10-04",
          items: [
            {
              rank: 5,
              url: `https://${DOMAIN}/p`,
              domain: DOMAIN,
              title: "own",
            },
          ],
        });
        await importAnswer("first", unit, "ok-without-own");

        const posted = await drainRetries(unit, [bad]);

        expect(posted).toBe(SERP_MEASUREMENT_MAX_RETRIES);
        const day = await serpMeasurementRepo.findByUnitDate(unit, DATE);
        expect(day).toMatchObject({
          status: "ok",
          providerTaskId: "first",
          retryCount: SERP_MEASUREMENT_MAX_RETRIES,
        });
        const stored = await serpRankingRepo.findLatestBySerpKeywordId(unit);
        expect(stored?.providerTaskId).toBe("first");
        await dropRetryJobs(unit);
      });
    },
  );

  it("stops when a partial day keeps answering empty", async () => {
    await withCleanDb(async () => {
      const unit = await setup();
      await importAnswer("first", unit, "partial");

      const posted = await drainRetries(unit, ["empty"]);

      expect(posted).toBe(SERP_MEASUREMENT_MAX_RETRIES);
      expect(
        await serpMeasurementRepo.findByUnitDate(unit, DATE),
      ).toMatchObject({
        status: "partial",
        providerTaskId: "first",
        retryCount: SERP_MEASUREMENT_MAX_RETRIES,
      });
      await dropRetryJobs(unit);
    });
  });

  it("closes a task that fails on a day that already has a result", async () => {
    await withCleanDb(async () => {
      const unit = await setup();
      // The error path files under today, so the stored result has to as well.
      const today = new Date().toISOString().slice(0, 10);
      const first = payload("first", unit, "ok-without-own");
      first.tasks[0]!.result[0]!.datetime = `${today} 00:10:00 +00:00`;
      await importSerpResult(first, JSON.stringify(first));
      await serpTaskLogRepo.insertLogRowsIgnoringDuplicates([
        { serpKeywordId: unit, providerTaskId: "errored" },
      ]);
      const body = {
        tasks: [
          {
            id: "errored",
            status_code: 40501,
            status_message: "Invalid Field.",
            data: { tag: `run:${unit}`, depth: 30 },
          },
        ],
      };

      await importSerpResult(body, JSON.stringify(body));

      expect(await serpTaskLogRepo.findOpenSerpKeywordIds([unit])).toEqual([]);
      await dropRetryJobs(unit);
    });
  });
});
