import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { DelayedError, Queue, Worker, type Job } from "bullmq";

import { getBullConnection } from "#server/infra/redis";
import { describeIntegration, truncateAll } from "#server/test/harness";
import { makeGscProperty, makeProject, makeUser } from "#server/test/factories";

/**
 * The order and the deferral of backfill jobs against a real BullMQ and Redis
 * (REDIS_URL), on queue names of this file's own.
 */

const names = vi.hoisted(() => {
  const suffix = `${process.pid}-${Date.now()}`;
  return {
    backfill: `test-gsc-backfill-${suffix}`,
    deferral: `test-gsc-deferral-${suffix}`,
  };
});
const state = vi.hoisted(() => ({ queue: null as unknown }));

vi.mock("#server/utils/gsc-oauth", () => ({
  decryptToken: vi.fn(async (value: string) => value),
}));
vi.mock("../lib/gsc-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/gsc-client")>()),
  GscClient: vi.fn(function () {
    return { query: vi.fn(async () => []) };
  }),
}));
vi.mock("#server/workers/queues", () => {
  const ignore = { add: vi.fn(async () => undefined) };
  return {
    queues: {
      get gscBackfill() {
        return state.queue;
      },
      unassignedKeywordDerive: ignore,
      pageDiscovery: ignore,
      brandRollup: ignore,
    },
  };
});

const { processGscBackfill } = await import("../processors/gsc-backfill");
const { queueGscBackfillRun } =
  await import("#server/services/gsc/backfill-sync");

describeIntegration("gsc-backfill on a real queue", () => {
  const queues: Queue[] = [];
  const workers: Worker[] = [];

  const makeQueue = (name: string) => {
    const queue = new Queue(name, {
      connection: getBullConnection(),
      defaultJobOptions: { attempts: 3 },
    });
    queues.push(queue);
    return queue;
  };

  const startWorker = (name: string, processor: (job: Job) => unknown) => {
    const worker = new Worker(name, async (job) => processor(job), {
      connection: getBullConnection().duplicate(),
      concurrency: 1,
    });
    workers.push(worker);
    return worker;
  };

  beforeAll(async () => {
    await truncateAll();
  });

  afterAll(async () => {
    await Promise.all(workers.map((worker) => worker.close()));
    for (const queue of queues) {
      await queue.obliterate({ force: true });
      await queue.close();
    }
    await truncateAll();
  });

  it("imports the newest window of every property before any older one", async () => {
    state.queue = makeQueue(names.backfill);
    await makeUser({ id: "queue-user", email: "queue@example.com" });
    const propertyIds: number[] = [];
    for (const name of ["first", "second"]) {
      const project = await makeProject({
        userId: "queue-user",
        cuid: `test-queue-${name}`,
      });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: "queue-user",
      });
      propertyIds.push(property.id);
      await queueGscBackfillRun({
        projectId: project.id,
        projectGscPropertyId: property.id,
        backfillMonths: 16,
      });
    }

    const finished: { propertyId: number; window: number }[] = [];
    const worker = startWorker(names.backfill, (job) =>
      processGscBackfill(job as never),
    );
    await new Promise<void>((resolve, reject) => {
      worker.on("completed", (job) => {
        finished.push({
          propertyId: job.data.projectGscPropertyId,
          window: job.data.window.index,
        });
        if (finished.length === 84) resolve();
      });
      worker.on("failed", (_job, error) => reject(error));
    });

    expect(finished.slice(0, 14).map((job) => job.window)).toEqual(
      Array.from({ length: 14 }, () => 0),
    );
    expect(new Set(finished.slice(0, 14).map((job) => job.propertyId))).toEqual(
      new Set(propertyIds),
    );
    expect(finished.map((job) => job.window)).toEqual(
      finished.map((job) => job.window).sort((a, b) => a - b),
    );
  }, 90_000);

  it("keeps attempts and priority of a deferred job and runs the next one meanwhile", async () => {
    const queue = makeQueue(names.deferral);
    await queue.add("first", {}, { priority: 10 });
    await queue.add("second", {}, { priority: 11 });
    await queue.add("third", {}, { priority: 12 });

    const runs: { name: string; attemptsMade: number; priority?: number }[] =
      [];
    const worker = startWorker(names.deferral, async (job) => {
      runs.push({
        name: job.name,
        attemptsMade: job.attemptsMade,
        priority: job.priority,
      });
      if (runs.length === 1) {
        await job.moveToDelayed(Date.now() + 300, job.token);
        throw new DelayedError();
      }
      // Long enough for the deferred job to be due again.
      if (job.name === "second") {
        await new Promise((resolve) => setTimeout(resolve, 800));
      }
    });
    await new Promise<void>((resolve) => {
      let completed = 0;
      worker.on("completed", () => {
        if (++completed === 3) resolve();
      });
    });

    expect(runs.map((run) => run.name)).toEqual([
      "first",
      "second",
      "first",
      "third",
    ]);
    expect(runs[2]).toEqual({ name: "first", attemptsMade: 0, priority: 10 });
  }, 30_000);
});
