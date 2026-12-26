/**
 * RANKH-161: due rank checks the daily run left without a task are posted the
 * same day by the hourly catch-up, through the daily run's own path. Covers the
 * three ways a day goes missing (the run does not start, its post fails, only
 * part was posted), an outage of several hours, the protection against paying
 * twice, units held at a spend limit and the operator mail after the last
 * attempt.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import { serpKeywords, serpTaskLog, user } from "#server/db/schema.postgres";
import { __resetEnvCacheForTests } from "#server/infra/env";
import { getRedis } from "#server/infra/redis";
import { __resetSerpRawStorageForTests } from "#server/infra/serp-raw-storage";
import { ProviderError } from "#server/services/provider/errors";
import { recordWorkerTaskEvent } from "#server/services/observability/worker-task-audit";
import { setProjectSpendLimit } from "#server/services/spend/project-spend";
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

const sendEmailMock = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("#server/emails/send", () => ({ sendEmail: sendEmailMock }));

vi.setConfig({ testTimeout: 120_000 });

const { enqueueSerpTasks } = await import("../enqueue");
const { listUnitsWithoutTaskToday, notifyMissingMeasurements, runSerpCatchUp } =
  await import("../catch-up");

type Input = { tag: string };
const unitOf = (input: Input) => Number(input.tag.split(":")[1]);

/** Connection refused before anything reached the provider: not billed. */
const connectionFailed = () =>
  new ProviderError(
    "provider_failed",
    "DataForSEO /v3/serp/google/organic/task_post connection failed: fetch failed",
    null,
    false,
  );
/** No answer: the provider may have taken and billed the batch. */
const timeout = () =>
  new ProviderError("provider_timeout", "timed out", null, true);

let taskCounter = 0;
let calls = 0;
/** Every unit id sent to the provider, failed calls included. */
let sent: number[] = [];
/** Unit ids of the calls the provider answered with task ids: paid for. */
let paid: number[] = [];
/** Fails every call while set. */
let outage: (() => Error) | null = null;
/** The calls (1-based) that fail, with what they throw. */
let failing = new Map<number, Error>();

beforeEach(() => {
  taskCounter = 0;
  calls = 0;
  sent = [];
  paid = [];
  outage = null;
  failing = new Map();
  sendEmailMock.mockClear();
  enqueueMock.mockReset();
  enqueueMock.mockImplementation(async (inputs: Input[]) => {
    calls += 1;
    sent.push(...inputs.map(unitOf));
    if (outage) throw outage();
    const failure = failing.get(calls);
    if (failure) throw failure;
    paid.push(...inputs.map(unitOf));
    return inputs.map(() => ({
      providerTaskId: `task-${(taskCounter += 1)}`,
      costUsd: 0.0006,
    }));
  });
});

let storageDir = "";
beforeAll(async () => {
  storageDir = await mkdtemp(join(tmpdir(), "serp-catch-up-"));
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

/** The current UTC day at `HH:MM`: the stamps of the run are of the same day. */
function todayAt(hour: number, minute = 30): Date {
  const now = new Date();
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate(),
      hour,
      minute,
    ),
  );
}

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
  return { ids, project };
}

const paidTwice = () => paid.length - new Set(paid).size;
const taskRows = async () => db.select().from(serpTaskLog);
const noMail = vi.fn(async () => false);
const attemptAt = (hour: number, notify = noMail) =>
  runSerpCatchUp({ now: () => todayAt(hour), notify });
/** The daily run's follow-ups are left out: only the catch-up is under test. */
const dailyRun = () =>
  enqueueSerpTasks(undefined, { scheduler: async () => {} });

describeIntegration("same-day catch-up of the daily SERP run", () => {
  it("posts every due unit when the daily run did not start", async () => {
    await withCleanDb(async () => {
      const { ids } = await keywords(5);
      expect((await listUnitsWithoutTaskToday(todayAt(5))).sort()).toEqual(
        [...ids].sort(),
      );

      const result = await attemptAt(5);

      expect(result).toMatchObject({ open: 5, enqueued: 5, missing: 0 });
      expect([...paid].sort()).toEqual([...ids].sort());
      expect(await taskRows()).toHaveLength(5);
    });
  });

  it("posts the units of a daily run whose post failed", async () => {
    await withCleanDb(async () => {
      await keywords(5);
      outage = connectionFailed;
      await expect(dailyRun()).rejects.toThrow(/connection failed/);
      expect(await taskRows()).toHaveLength(0);

      outage = null;
      const result = await attemptAt(5);

      expect(result).toMatchObject({ open: 5, enqueued: 5, missing: 0 });
      expect(paidTwice()).toBe(0);
    });
  });

  it("posts only the rest when the daily run posted part of the units", async () => {
    await withCleanDb(async () => {
      await keywords(150);
      failing.set(2, connectionFailed());
      await expect(dailyRun()).rejects.toThrow(/connection failed/);
      expect(paid).toHaveLength(100);

      const result = await attemptAt(5);

      expect(result).toMatchObject({ open: 50, enqueued: 50, missing: 0 });
      expect(paid).toHaveLength(150);
      expect(paidTwice()).toBe(0);
      expect(await taskRows()).toHaveLength(150);
    });
  });

  it("does not post a unit again whose batch got no answer and may have been billed", async () => {
    await withCleanDb(async () => {
      const { ids } = await keywords(150);
      failing.set(1, timeout());
      const daily = await dailyRun();
      expect(daily.unconfirmed).toBe(100);
      const unconfirmed = sent.slice(0, 100);

      const result = await attemptAt(5);

      expect(result).toMatchObject({ open: 50, enqueued: 50, missing: 0 });
      // Sent once in the batch without an answer, never again.
      for (const id of unconfirmed) {
        expect(sent.filter((unit) => unit === id)).toHaveLength(1);
      }
      expect(new Set(sent)).toEqual(new Set(ids));
      expect(sent).toHaveLength(150);
    });
  });

  it("loses no day to an outage of several hours that ends the same day", async () => {
    await withCleanDb(async () => {
      const { ids } = await keywords(8);
      outage = connectionFailed;
      await expect(dailyRun()).rejects.toThrow();
      for (const hour of [5, 6]) {
        const result = await attemptAt(hour);
        expect(result).toMatchObject({ open: 8, enqueued: 0, missing: 8 });
        expect(result.error).toMatch(/connection failed/);
        expect(result.notified).toBe(false);
      }

      outage = null;
      expect(await attemptAt(7)).toMatchObject({ enqueued: 8, missing: 0 });
      // Later attempts find nothing open and leave the provider alone.
      const callsBefore = calls;
      expect(await attemptAt(8)).toMatchObject({ open: 0, attempted: false });
      expect(calls).toBe(callsBefore);

      expect([...paid].sort()).toEqual([...ids].sort());
      expect(await listUnitsWithoutTaskToday(todayAt(9))).toEqual([]);
    });
  });

  it("does nothing when nothing is open", async () => {
    await withCleanDb(async () => {
      await keywords(3);
      await dailyRun();
      const enqueue = vi.fn();

      const result = await runSerpCatchUp({
        now: () => todayAt(5),
        enqueue,
        notify: noMail,
      });

      expect(result).toMatchObject({ open: 0, attempted: false });
      expect(enqueue).not.toHaveBeenCalled();
    });
  });

  it("leaves units alone that are not due today or still have an open task", async () => {
    await withCleanDb(async () => {
      const { ids } = await keywords(3, "medium");
      const [weekly, inFlight, due] = ids as [number, number, number];
      const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
      // Measured two days ago: a weekly unit is not due.
      await db
        .update(serpKeywords)
        .set({ lastEnqueuedAt: twoDaysAgo })
        .where(eq(serpKeywords.id, weekly));
      // Its task of an earlier day has not delivered yet.
      await db.insert(serpTaskLog).values({
        serpKeywordId: inFlight,
        providerTaskId: "older-task",
        enqueuedAt: twoDaysAgo,
      });

      expect(await listUnitsWithoutTaskToday(todayAt(5))).toEqual([due]);
      expect(await attemptAt(5)).toMatchObject({ open: 1, enqueued: 1 });
      expect(paid).toEqual([due]);
    });
  });

  it("does not count units held at a spend limit as missing and sends no mail for them", async () => {
    await withCleanDb(async () => {
      const { ids, project } = await keywords(2);
      await db
        .insert(user)
        .values({
          id: "admin-1",
          name: "Admin",
          email: "admin@example.com",
          emailVerified: true,
          role: "admin",
        })
        .onConflictDoNothing();
      await setProjectSpendLimit("admin-1", project.cuid, 0);
      const notify = vi.fn(async () => true);

      const result = await attemptAt(20, notify);

      expect(result).toMatchObject({
        open: 2,
        enqueued: 0,
        spendLimited: 2,
        missing: 0,
        notified: false,
      });
      expect(paid).toEqual([]);
      expect(notify).not.toHaveBeenCalled();
      // Still due: the first run that fits the limit posts them.
      expect((await listUnitsWithoutTaskToday(todayAt(20))).sort()).toEqual(
        [...ids].sort(),
      );
    });
  });

  it("tells the operator after the last attempt, with the count and the last error", async () => {
    await withCleanDb(async () => {
      await keywords(8);
      outage = connectionFailed;
      const notify = vi.fn(async () => true);

      // Before the last attempt: no mail.
      expect(await attemptAt(19, notify)).toMatchObject({ missing: 8 });
      expect(notify).not.toHaveBeenCalled();

      const result = await attemptAt(20, notify);

      expect(result).toMatchObject({ missing: 8, notified: true });
      expect(notify).toHaveBeenCalledWith({
        date: todayAt(20).toISOString().slice(0, 10),
        missing: 8,
        lastError: expect.stringMatching(/connection failed: fetch failed/),
      });
    });
  });

  it("quotes the last error of the day when the last attempt itself did not fail", async () => {
    await withCleanDb(async () => {
      await keywords(1);
      await recordWorkerTaskEvent({
        source: "queue",
        eventType: "failed",
        taskName: "serp-enqueue",
        queueName: "serp-enqueue",
        status: "failure",
        errorMessage:
          "connect to https://user:secret@api.dataforseo.com failed: getaddrinfo EAI_AGAIN",
      });
      const notify = vi.fn(async () => true);
      // The provider takes the task but answers without a task id.
      enqueueMock.mockImplementation(async (inputs: Input[]) =>
        inputs.map(() => ({ providerTaskId: null, costUsd: null })),
      );

      const result = await attemptAt(20, notify);

      expect(result).toMatchObject({ missing: 1, error: null });
      const [call] = notify.mock.calls[0] as unknown as [{ lastError: string }];
      expect(call.lastError).toMatch(/EAI_AGAIN/);
      expect(call.lastError).not.toContain("secret");
    });
  });
});

describeIntegration("operator mail of the SERP catch-up", () => {
  beforeEach(async () => {
    await getRedis().del("serp:catch-up:notify:2026-12-25");
  });

  it("mails every admin once per UTC day", async () => {
    await withCleanDb(async () => {
      await db.insert(user).values([
        {
          id: "admin-1",
          name: "Admin",
          email: "admin@example.com",
          emailVerified: true,
          role: "admin",
          locale: "de",
        },
        {
          id: "admin-2",
          name: "Admin 2",
          email: "admin2@example.com",
          emailVerified: true,
          role: "admin",
        },
      ]);
      const input = {
        date: "2026-12-25",
        missing: 8,
        lastError: "connection failed: fetch failed",
      };

      expect(await notifyMissingMeasurements(input)).toBe(true);
      expect(await notifyMissingMeasurements(input)).toBe(false);

      expect(sendEmailMock).toHaveBeenCalledTimes(2);
      expect(sendEmailMock).toHaveBeenCalledWith(
        expect.objectContaining({
          template: "SerpCatchUp",
          to: "admin@example.com",
          locale: "de",
          subject: "Rank-Tracking: 8 Messungen am 2026-12-25 ausgeblieben",
          props: expect.objectContaining({
            missing: 8,
            lastAttempt: "20:30",
            lastError: "connection failed: fetch failed",
          }),
        }),
      );
    });
  });

  it("lets a later attempt send again when no mail went out", async () => {
    await withCleanDb(async () => {
      await db.insert(user).values({
        id: "admin-1",
        name: "Admin",
        email: "admin@example.com",
        emailVerified: true,
        role: "admin",
      });
      const input = { date: "2026-12-25", missing: 1, lastError: null };
      sendEmailMock.mockRejectedValueOnce(new Error("smtp down"));

      expect(await notifyMissingMeasurements(input)).toBe(false);
      expect(await notifyMissingMeasurements(input)).toBe(true);
    });
  });
});
