import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq, inArray, isNotNull, like, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  providerCostEntries,
  serpDayWithheld,
  serpKeywords,
  serpTaskLog,
} from "#server/db/schema.postgres";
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
import { serpTaskUsd } from "~~/shared/utils/serp-cost-estimate";

import { DEFAULT_SERP_DEPTH } from "../constants";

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
const { MAX_FOLLOW_UPS, unansweredStampCutoff } = await import("../follow-up");
type Scheduled = { ids: number[]; followUp: number };

const PRICE = serpTaskUsd({ depth: DEFAULT_SERP_DEPTH, hasOperator: false });
const DAY_MS = 24 * 60 * 60 * 1000;
const timeout = () =>
  new ProviderError("provider_timeout", "timed out", null, true);

/** The unit id a posted input carries in its tag. */
const unitOf = (input: { tag: string }) => Number(input.tag.split(":")[1]);

let taskCounter = 0;
/** Every unit id the provider was asked for, one entry per post. */
let posted: number[] = [];
/** Which call numbers (1-based) of the provider fail without an answer. */
let failingCalls = new Set<number>();
let calls = 0;

beforeEach(() => {
  taskCounter = 0;
  posted = [];
  calls = 0;
  failingCalls = new Set();
  enqueueMock.mockReset();
  enqueueMock.mockImplementation(async (inputs: { tag: string }[]) => {
    calls += 1;
    if (failingCalls.has(calls)) throw timeout();
    posted.push(...inputs.map(unitOf));
    return inputs.map(() => ({
      providerTaskId: `task-${(taskCounter += 1)}`,
      costUsd: PRICE,
    }));
  });
});

let storageDir = "";
beforeAll(async () => {
  storageDir = await mkdtemp(join(tmpdir(), "serp-enqueue-follow-up-"));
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

/** One project tracking `count` weekly keywords; returns the unit ids in order. */
async function weeklyKeywords(count: number) {
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id });
  const ids: number[] = [];
  for (let n = 0; n < count; n += 1) {
    const keyword = `kw-${n}`;
    const unit = await makeSerpKeyword({
      keyword,
      normalizedKeyword: keyword,
      fetchFrequency: "medium",
    });
    await makeTrackedKeyword({
      projectId: project.id,
      serpKeywordId: unit.id,
      keyword,
      normalizedKeyword: keyword,
      fetchFrequency: "medium",
    });
    ids.push(unit.id);
  }
  return { project, ids };
}

const stampOf = async (ids: number[]) => {
  const rows = await db
    .select({ id: serpKeywords.id, at: serpKeywords.lastEnqueuedAt })
    .from(serpKeywords)
    .where(inArray(serpKeywords.id, ids));
  return new Map(rows.map((row) => [row.id, row.at]));
};

const unconfirmedEntries = async () =>
  db
    .select()
    .from(providerCostEntries)
    .where(like(providerCostEntries.endpoint, "%#unconfirmed"));

/**
 * Runs a scheduled run and every follow-up it asks for, the way the queue
 * would. Returns the follow-ups in the order they were scheduled.
 */
async function runWithFollowUps(first?: number[]) {
  const scheduled: Scheduled[] = [];
  const queue: Scheduled[] = [];
  const scheduler = vi.fn(
    async (_queue: string, ids: number[], followUp: number) => {
      scheduled.push({ ids, followUp });
      queue.push({ ids, followUp });
    },
  );
  const results = [await enqueueSerpTasks(first, { scheduler })];
  while (queue.length > 0) {
    const next = queue.shift()!;
    results.push(
      await enqueueSerpTasks(next.ids, {
        scheduler,
        followUp: next.followUp,
      }),
    );
  }
  return { results, scheduled };
}

describeIntegration(
  "a batch that gets no answer, without any limit set",
  () => {
    it("posts every other unit the same day exactly once and measures the unconfirmed ones again the next day", async () => {
      await withCleanDb(async () => {
        const { ids } = await weeklyKeywords(450);
        failingCalls = new Set([2]);

        const { results, scheduled } = await runWithFollowUps();

        // Batch 2 (units 101..200) got no answer; the run stopped there and handed
        // batches 3 to 5 to one follow-up with their ids.
        expect(scheduled).toHaveLength(1);
        expect(scheduled[0]!.followUp).toBe(1);
        expect(scheduled[0]!.ids.sort((a, b) => a - b)).toEqual(ids.slice(200));
        expect(results[0]).toMatchObject({
          enqueued: 100,
          unconfirmed: 100,
          deferred: 250,
        });
        expect(results[1]).toMatchObject({ enqueued: 250, unconfirmed: 0 });

        // 350 units were posted, each exactly once; the 100 of the failed batch
        // were sent once and never came back.
        expect(posted).toHaveLength(350);
        expect(new Set(posted).size).toBe(350);
        expect(await db.select().from(serpTaskLog)).toHaveLength(350);
        // Booked at the estimate, one entry per unit, no task id.
        const booked = await unconfirmedEntries();
        expect(booked).toHaveLength(100);
        expect(booked.every((entry) => entry.externalTaskId === null)).toBe(
          true,
        );

        // All 450 are stamped today: nothing posts the failed batch again today.
        const stamps = await stampOf(ids);
        expect([...stamps.values()].every((at) => at !== null)).toBe(true);
        const again = await enqueueSerpTasks();
        expect(again.enqueued).toBe(0);

        // A day later no result of the failed batch has turned up. The sweep
        // clears their stamp; the 350 that were posted keep theirs.
        const failed = ids.slice(100, 200);
        await db.execute(
          sql`update serp_keywords set last_enqueued_at = last_enqueued_at - interval '25 hours'`,
        );
        await db.execute(
          sql`update serp_task_log set enqueued_at = enqueued_at - interval '25 hours'`,
        );
        const cleared = await serpKeywordRepo.clearUnansweredStamps(
          new Date(Date.now() - DAY_MS),
        );
        expect(cleared.sort((a, b) => a - b)).toEqual(failed);

        posted = [];
        const nextDay = await enqueueSerpTasks();
        expect(nextDay.enqueued).toBe(100);
        expect(posted.sort((a, b) => a - b)).toEqual(failed);
      });
    });

    it("does not post a unit of the failed batch again when its result came in", async () => {
      await withCleanDb(async () => {
        const { ids } = await weeklyKeywords(3);
        failingCalls = new Set([1]);
        await enqueueSerpTasks();
        expect(posted).toHaveLength(0);

        // The provider had the tasks after all: one result was imported.
        await db.execute(
          sql`update serp_keywords set last_enqueued_at = now() - interval '25 hours'`,
        );
        await db
          .update(serpKeywords)
          .set({ lastMeasuredAt: new Date() })
          .where(eq(serpKeywords.id, ids[0]!));

        const cleared = await serpKeywordRepo.clearUnansweredStamps(
          new Date(Date.now() - DAY_MS),
        );
        expect(cleared.sort((a, b) => a - b)).toEqual(ids.slice(1));

        const nextDay = await enqueueSerpTasks();
        expect(nextDay.enqueued).toBe(2);
        expect(posted).not.toContain(ids[0]);
      });
    });

    it("keeps the stamp of a unit that has a task log row, and one younger than a day", async () => {
      await withCleanDb(async () => {
        const { ids } = await weeklyKeywords(2);
        await enqueueSerpTasks();
        expect(await db.select().from(serpTaskLog)).toHaveLength(2);
        await db.execute(
          sql`update serp_keywords set last_enqueued_at = now() - interval '25 hours'`,
        );
        expect(
          await serpKeywordRepo.clearUnansweredStamps(
            new Date(Date.now() - DAY_MS),
          ),
        ).toEqual([]);

        // Without a log row but only an hour old: still inside the grace period.
        await db.delete(serpTaskLog);
        await db.execute(
          sql`update serp_keywords set last_enqueued_at = now() - interval '1 hour'`,
        );
        expect(
          await serpKeywordRepo.clearUnansweredStamps(
            new Date(Date.now() - DAY_MS),
          ),
        ).toEqual([]);
        expect((await stampOf(ids)).get(ids[0]!)).not.toBeNull();
      });
    });
  },
);

describeIntegration("when an unanswered stamp is freed", () => {
  const clearedAt = async (stampedAt: string, sweepAt: string) =>
    withCleanDb(async () => {
      const { ids } = await weeklyKeywords(1);
      await db
        .update(serpKeywords)
        .set({ lastEnqueuedAt: new Date(stampedAt) });
      const cleared = await serpKeywordRepo.clearUnansweredStamps(
        unansweredStampCutoff(new Date(sweepAt)),
      );
      return cleared.length === ids.length;
    });

  it("frees the stamp of the 04:00 run before the next day's 04:00 run", async () => {
    // The last sweep before the next run.
    expect(
      await clearedAt("2026-12-10T04:00:30Z", "2026-12-11T03:30:00Z"),
    ).toBe(true);
    // A follow-up of the same run, three delays and timeouts later.
    expect(
      await clearedAt("2026-12-10T04:45:00Z", "2026-12-11T03:30:00Z"),
    ).toBe(true);
  });

  it("frees nothing on the day of the post, and waits at least twelve hours", async () => {
    expect(
      await clearedAt("2026-12-10T04:00:30Z", "2026-12-10T23:30:00Z"),
    ).toBe(false);
    expect(
      await clearedAt("2026-12-10T23:00:00Z", "2026-12-11T03:30:00Z"),
    ).toBe(false);
    expect(
      await clearedAt("2026-12-10T23:00:00Z", "2026-12-11T11:30:00Z"),
    ).toBe(true);
  });
});

describeIntegration("a full outage", () => {
  it("makes a bounded number of attempts and bookings, and leaves the rest for the next run", async () => {
    await withCleanDb(async () => {
      const { ids } = await weeklyKeywords(450);
      // Every call times out.
      enqueueMock.mockReset();
      enqueueMock.mockImplementation(async () => {
        calls += 1;
        throw timeout();
      });

      const { results, scheduled } = await runWithFollowUps();

      // The scheduled run plus MAX_FOLLOW_UPS follow-ups, one attempt each.
      expect(calls).toBe(1 + MAX_FOLLOW_UPS);
      expect(scheduled.map((job) => job.followUp)).toEqual([1, 2, 3]);
      expect(results).toHaveLength(1 + MAX_FOLLOW_UPS);
      // 100 units booked per attempt, never more than that.
      expect(await unconfirmedEntries()).toHaveLength(
        100 * (1 + MAX_FOLLOW_UPS),
      );
      expect(await db.select().from(serpTaskLog)).toHaveLength(0);

      // What no attempt reached is not stamped: the next scheduled run takes it.
      const stamps = await stampOf(ids);
      const stamped = [...stamps.values()].filter((at) => at !== null);
      expect(stamped).toHaveLength(100 * (1 + MAX_FOLLOW_UPS));
      expect(
        [...stamps.entries()].filter(([, at]) => at === null),
      ).toHaveLength(450 - 100 * (1 + MAX_FOLLOW_UPS));
      expect(results.at(-1)).toMatchObject({ deferred: 0 });
    });
  });
});

describeIntegration("the other failures of a run", () => {
  it("a failure that cannot have been billed still fails the job so the queue retries it, and keeps what was posted stamped", async () => {
    await withCleanDb(async () => {
      const { ids } = await weeklyKeywords(150);
      enqueueMock.mockReset();
      enqueueMock.mockImplementation(async (inputs: { tag: string }[]) => {
        calls += 1;
        if (calls === 2) {
          throw new ProviderError("provider_failed", "refused", null, false);
        }
        posted.push(...inputs.map(unitOf));
        return inputs.map(() => ({
          providerTaskId: `task-${(taskCounter += 1)}`,
          costUsd: PRICE,
        }));
      });

      await expect(enqueueSerpTasks()).rejects.toBeInstanceOf(ProviderError);
      const stamps = await stampOf(ids);
      expect([...stamps.values()].filter((at) => at !== null)).toHaveLength(
        100,
      );
      expect(await unconfirmedEntries()).toHaveLength(0);

      // The retry posts only the rest.
      posted = [];
      const retry = await enqueueSerpTasks();
      expect(retry.enqueued).toBe(50);
      expect(new Set(posted).size).toBe(50);
    });
  });

  it("fails the run when the provider refuses every task, charging and stamping nothing", async () => {
    await withCleanDb(async () => {
      const { ids } = await weeklyKeywords(3);
      enqueueMock.mockReset();
      enqueueMock.mockImplementation(async (inputs: unknown[]) =>
        inputs.map(() => ({
          providerTaskId: null,
          costUsd: null,
          rejectedStatusCode: 40210,
        })),
      );

      await expect(enqueueSerpTasks()).rejects.toMatchObject({
        code: "provider_out_of_balance",
      });

      expect(await db.select().from(providerCostEntries)).toHaveLength(0);
      expect(await db.select().from(serpTaskLog)).toHaveLength(0);
      const stamps = await stampOf(ids);
      expect([...stamps.values()].every((at) => at === null)).toBe(true);
      // The next attempt, once the balance is topped up, posts them.
      enqueueMock.mockImplementation(async (inputs: { tag: string }[]) =>
        inputs.map(() => ({
          providerTaskId: `task-${(taskCounter += 1)}`,
          costUsd: PRICE,
        })),
      );
      expect((await enqueueSerpTasks()).enqueued).toBe(3);
    });
  });

  it("still books and stamps a posted batch when its task log rows cannot be written, and posts it only once", async () => {
    await withCleanDb(async () => {
      const { ids } = await weeklyKeywords(3);
      // The log insert is refused by the database itself, so the real write
      // path runs. (A NOT VALID check is enforced for every new row.)
      await db.execute(sql`
        alter table serp_task_log add constraint serp_task_log_refuse check (false) not valid
      `);
      try {
        const result = await enqueueSerpTasks();
        expect(result).toMatchObject({ enqueued: 3 });
      } finally {
        await db.execute(
          sql`alter table serp_task_log drop constraint serp_task_log_refuse`,
        );
      }

      expect(posted).toHaveLength(3);
      expect(await db.select().from(serpTaskLog)).toHaveLength(0);
      const ledger = await db
        .select()
        .from(providerCostEntries)
        .where(isNotNull(providerCostEntries.externalTaskId));
      expect(ledger).toHaveLength(3);
      const stamps = await stampOf(ids);
      expect([...stamps.values()].every((at) => at !== null)).toBe(true);

      posted = [];
      await enqueueSerpTasks();
      expect(posted).toHaveLength(0);
    });
  });
});

describeIntegration("withheld days of a batch that got no answer", () => {
  it("shows a project the day it was charged for through the unconfirmed booking", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({ userId: owner.id });
      const unit = await makeSerpKeyword({
        keyword: "hochzeit",
        normalizedKeyword: "hochzeit",
        fetchFrequency: "high",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "hochzeit",
        normalizedKeyword: "hochzeit",
        fetchFrequency: "high",
      });
      const today = new Date().toISOString().slice(0, 10);
      // An earlier check of the same day had withheld the day from this project.
      await db
        .insert(serpDayWithheld)
        .values({ projectId: project.id, serpKeywordId: unit.id, date: today });
      failingCalls = new Set([1]);

      const result = await enqueueSerpTasks([unit.id]);

      expect(result).toMatchObject({ unconfirmed: 1 });
      const withheld = await db
        .select()
        .from(serpDayWithheld)
        .where(
          and(
            eq(serpDayWithheld.projectId, project.id),
            eq(serpDayWithheld.serpKeywordId, unit.id),
          ),
        );
      expect(withheld).toHaveLength(0);
    });
  });
});
