/**
 * A unit is posted, and so paid for, at most once per UTC day by scheduled
 * work: the daily run, a second run of it and the follow-up of a run that
 * stopped early. First measurements and retries go out as asked.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { serpKeywords, serpTaskLog } from "#server/db/schema.postgres";
import { __resetEnvCacheForTests } from "#server/infra/env";
import { __resetSerpRawStorageForTests } from "#server/infra/serp-raw-storage";
import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import { ProviderError } from "#server/services/provider/errors";
import {
  makeProject,
  makeSerpKeyword,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import { queues } from "#server/workers/queues";

const enqueueMock = vi.hoisted(() => vi.fn());
vi.mock("#server/workers/lib/serp/dataforseo", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("#server/workers/lib/serp/dataforseo")
  >()),
  DataForSeoSerpProvider: vi.fn(function () {
    return { enqueue: enqueueMock };
  }),
}));

vi.setConfig({ testTimeout: 120_000 });

const { enqueueSerpTasks } = await import("../enqueue");
const { unansweredStampCutoff } = await import("../follow-up");
const { importSerpResult } = await import("../import");

type Scheduled = { ids: number[]; followUp: number; requested?: boolean };
type Input = { tag: string };

const DAY_MS = 86_400_000;
const unitOf = (input: Input) => Number(input.tag.split(":")[1]);
const timeout = () =>
  new ProviderError("provider_timeout", "timed out", null, true);

let taskCounter = 0;
let calls = 0;
/** Every unit id sent to the provider, failed calls included. */
let sent: number[] = [];
/** The calls (1-based) that fail, with what they throw. */
let failing = new Map<number, Error>();

const answer = (inputs: Input[]) =>
  inputs.map(() => ({
    providerTaskId: `task-${(taskCounter += 1)}`,
    costUsd: 0.0006,
  }));

beforeEach(() => {
  taskCounter = 0;
  calls = 0;
  sent = [];
  failing = new Map();
  enqueueMock.mockReset();
  enqueueMock.mockImplementation(async (inputs: Input[]) => {
    calls += 1;
    sent.push(...inputs.map(unitOf));
    const failure = failing.get(calls);
    if (failure) throw failure;
    return answer(inputs);
  });
});

let storageDir = "";
beforeAll(async () => {
  storageDir = await mkdtemp(join(tmpdir(), "serp-same-day-"));
  vi.stubEnv("SERP_RAW_STORAGE_PATH", storageDir);
  __resetEnvCacheForTests();
  __resetSerpRawStorageForTests();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  __resetEnvCacheForTests();
  __resetSerpRawStorageForTests();
  await queues.serpEnqueue.close();
  await rm(storageDir, { recursive: true, force: true });
});

async function keywords(
  count: number,
  fetchFrequency: "high" | "medium" = "high",
) {
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id });
  const ids: number[] = [];
  for (let n = 0; n < count; n += 1) {
    const keyword = `kw-${n}`;
    const unit = await makeSerpKeyword({
      keyword,
      normalizedKeyword: keyword,
      fetchFrequency,
    });
    await makeTrackedKeyword({
      projectId: project.id,
      serpKeywordId: unit.id,
      keyword,
      normalizedKeyword: keyword,
      fetchFrequency,
    });
    ids.push(unit.id);
  }
  return ids;
}

const sentTwice = () => sent.length - new Set(sent).size;

/** Every posted task has delivered its result. */
async function retrieveAll() {
  await db.update(serpTaskLog).set({ retrievedAt: new Date() });
  await db.update(serpKeywords).set({ lastMeasuredAt: new Date() });
}

const collect = (into: Scheduled[]) => ({
  scheduler: async (
    _queue: string,
    ids: number[],
    followUp: number,
    requested?: boolean,
  ) => void into.push({ ids, followUp, requested }),
});

const followUpOf = (job: Scheduled) =>
  enqueueSerpTasks(job.ids, {
    followUp: job.followUp,
    requested: job.requested,
    scheduler: async () => {},
  });

describeIntegration("one paid post per unit and day", () => {
  it("does not post a daily unit again when the scheduled run executes twice", async () => {
    await withCleanDb(async () => {
      await keywords(150);
      failing.set(1, timeout());
      const jobs: Scheduled[] = [];
      await enqueueSerpTasks(undefined, collect(jobs));
      await enqueueSerpTasks(undefined, collect(jobs));
      expect(sentTwice()).toBe(0);
      expect(sent).toHaveLength(150);
    });
  });

  it("lets a follow-up skip what a later run already posted", async () => {
    await withCleanDb(async () => {
      await keywords(250);
      failing.set(1, timeout());
      const jobs: Scheduled[] = [];
      await enqueueSerpTasks(undefined, collect(jobs));
      await enqueueSerpTasks(undefined, collect([]));
      await retrieveAll();
      for (const job of jobs) await followUpOf(job);
      expect(sentTwice()).toBe(0);
    });
  });

  it("does not repeat the batches a retried follow-up had already posted", async () => {
    await withCleanDb(async () => {
      const ids = await keywords(150);
      failing.set(2, new ProviderError("provider_failed", "500", 500, false));
      await expect(enqueueSerpTasks(ids, { followUp: 1 })).rejects.toBeTruthy();
      await retrieveAll();
      sent = sent.slice(0, 100); // the refused batch was never posted
      expect((await enqueueSerpTasks(ids, { followUp: 1 })).enqueued).toBe(50);
      expect(sentTwice()).toBe(0);
    });
  });

  it("holds a follow-up to the admin pause and the cadence", async () => {
    await withCleanDb(async () => {
      const paused = await keywords(2);
      await db.update(serpKeywords).set({ active: false });
      expect((await enqueueSerpTasks(paused, { followUp: 1 })).enqueued).toBe(
        0,
      );

      await db.update(serpKeywords).set({
        active: true,
        fetchFrequency: "medium",
        lastEnqueuedAt: new Date(Date.now() - 2 * DAY_MS),
      });
      expect((await enqueueSerpTasks(paused, { followUp: 1 })).enqueued).toBe(
        0,
      );
      expect(sent).toEqual([]);
    });
  });

  it("does not let two overlapping runs post the same units", async () => {
    await withCleanDb(async () => {
      await keywords(120);
      const [a, b] = await Promise.all([
        enqueueSerpTasks(),
        enqueueSerpTasks(),
      ]);
      expect(a.enqueued + b.enqueued).toBe(120);
      expect(sentTwice()).toBe(0);
    });
  });

  it("gives a unit that was not posted its old stamp back", async () => {
    await withCleanDb(async () => {
      const [id] = await keywords(1);
      const before = new Date(Date.now() - 2 * DAY_MS);
      await db.update(serpKeywords).set({ lastEnqueuedAt: before });
      failing.set(1, new ProviderError("provider_failed", "500", 500, false));
      await expect(enqueueSerpTasks()).rejects.toBeTruthy();
      const [row] = await db
        .select()
        .from(serpKeywords)
        .where(eq(serpKeywords.id, id!));
      expect(row!.lastEnqueuedAt).toEqual(before);
      expect((await enqueueSerpTasks()).enqueued).toBe(1);
    });
  });

  it("still sends a first measurement or retry for a unit the daily run posted today", async () => {
    await withCleanDb(async () => {
      const ids = await keywords(1);
      await enqueueSerpTasks();
      await retrieveAll();
      expect((await enqueueSerpTasks(ids)).enqueued).toBe(1);
      expect(sent).toHaveLength(2);
    });
  });

  it("keeps the follow-up of a first measurement free of the cadence", async () => {
    await withCleanDb(async () => {
      const ids = await keywords(150, "medium");
      // Weekly units measured two days ago, asked for by id all the same.
      await db
        .update(serpKeywords)
        .set({ lastEnqueuedAt: new Date(Date.now() - 2 * DAY_MS) });
      failing.set(1, timeout());
      const jobs: Scheduled[] = [];
      await enqueueSerpTasks(ids, collect(jobs));
      expect(jobs).toMatchObject([{ followUp: 1, requested: true }]);
      expect((await followUpOf(jobs[0]!)).enqueued).toBe(50);
    });
  });

  it("does not free and repeat a unit whose result came in while the post was waiting", async () => {
    await withCleanDb(async () => {
      await keywords(1, "medium");
      enqueueMock.mockImplementation(async (inputs: Input[]) => {
        sent.push(...inputs.map(unitOf));
        const payload = {
          tasks: [
            {
              id: "prov-1",
              status_code: 20000,
              status_message: "Ok.",
              cost: 0,
              data: {
                tag: inputs[0]!.tag,
                keyword: "kw-0",
                location_code: 2276,
                language_code: "de",
                device: "desktop",
                depth: 100,
              },
              result: [
                {
                  keyword: "kw-0",
                  datetime:
                    new Date().toISOString().replace("T", " ").slice(0, 19) +
                    " +00:00",
                  item_types: ["organic"],
                  items: [
                    {
                      type: "organic",
                      rank_group: 1,
                      rank_absolute: 1,
                      domain: "x.de",
                      url: "https://x.de/",
                      title: "x",
                    },
                  ],
                },
              ],
            },
          ],
        };
        await importSerpResult(payload, JSON.stringify(payload));
        // The answer to the post is lost only after the result is in.
        await new Promise((resolve) => setTimeout(resolve, 20));
        throw timeout();
      });
      await enqueueSerpTasks();

      const [row] = await db.select().from(serpKeywords);
      expect(row!.lastMeasuredAt!.getTime()).toBeGreaterThanOrEqual(
        row!.lastEnqueuedAt!.getTime(),
      );
      const nextDay = new Date(Date.now() + DAY_MS);
      expect(
        await serpKeywordRepo.clearUnansweredStamps(
          unansweredStampCutoff(nextDay),
        ),
      ).toEqual([]);
    });
  });
});
