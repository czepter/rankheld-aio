import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  providerCharges,
  serpDayWithheld,
  serpKeywords,
  serpTaskLog,
  spendReservations,
  spendSkips,
  user,
} from "#server/db/schema.postgres";
import { __resetEnvCacheForTests } from "#server/infra/env";
import { __resetSerpRawStorageForTests } from "#server/infra/serp-raw-storage";
import * as serpMeasurementRepo from "#server/repositories/serp-measurement.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import { updateInstanceSettings } from "#server/services/settings/instance-settings";
import { setProjectSpendLimit } from "#server/services/spend/project-spend";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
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

const { enqueueSerpTasks } = await import("../enqueue");
const { importSerpResult } = await import("../import");
const { getProjectSerpLatestDayBreakdown } = await import("../trend");

const PRICE = serpTaskUsd({ depth: DEFAULT_SERP_DEPTH, hasOperator: false });
const today = () => new Date().toISOString().slice(0, 10);

const ADMIN_ID = "admin-1";
async function ensureAdmin() {
  await db
    .insert(user)
    .values({
      id: ADMIN_ID,
      name: "Admin",
      email: "admin@example.com",
      emailVerified: true,
      role: "admin",
    })
    .onConflictDoNothing();
}

async function limit(cuid: string, value: number | null | "inherit") {
  await ensureAdmin();
  await setProjectSpendLimit(ADMIN_ID, cuid, value);
}

/** Two projects tracking one unit, like two customers on the same keyword. */
async function twoProjectsOnOneUnit(fetchFrequency = "high") {
  const owner = await makeUser();
  const a = await makeProject({ userId: owner.id, rootUrl: "https://a.de/" });
  const b = await makeProject({ userId: owner.id, rootUrl: "https://b.de/" });
  const unit = await makeSerpKeyword({
    keyword: "hochzeit",
    normalizedKeyword: "hochzeit",
    fetchFrequency,
  });
  for (const project of [a, b]) {
    await makeTrackedKeyword({
      projectId: project.id,
      serpKeywordId: unit.id,
      keyword: "hochzeit",
      normalizedKeyword: "hochzeit",
      fetchFrequency,
    });
  }
  return { a, b, unit };
}

let taskCounter = 0;
beforeEach(() => {
  taskCounter = 0;
  enqueueMock.mockReset();
  enqueueMock.mockImplementation(async (inputs: unknown[]) =>
    inputs.map(() => ({
      providerTaskId: `task-${(taskCounter += 1)}`,
      costUsd: PRICE,
    })),
  );
});

let storageDir = "";
beforeAll(async () => {
  storageDir = await mkdtemp(join(tmpdir(), "serp-enqueue-spend-"));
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

const chargesOf = async (projectId: number) =>
  db
    .select()
    .from(providerCharges)
    .where(eq(providerCharges.projectId, projectId));

describeIntegration("rank checks against the spend limits", () => {
  it("charges two projects within their limits the full price each", async () => {
    await withCleanDb(async () => {
      const { a, b, unit } = await twoProjectsOnOneUnit();
      await limit(a.cuid, 5);
      await limit(b.cuid, 5);

      const result = await enqueueSerpTasks([unit.id]);

      expect(result).toMatchObject({ enqueued: 1, skippedSpendLimit: 0 });
      for (const project of [a, b]) {
        const rows = await chargesOf(project.id);
        expect(rows).toHaveLength(1);
        expect(rows[0]!.chargedUsd).toBeCloseTo(PRICE, 8);
      }
      expect(await db.select().from(serpDayWithheld)).toHaveLength(0);
      expect(await db.select().from(spendSkips)).toHaveLength(0);
      // Every reservation of the batch is settled, none stays open.
      const reservations = await db.select().from(spendReservations);
      expect(reservations.length).toBeGreaterThan(0);
      expect(reservations.every((row) => row.state === "settled")).toBe(true);
    });
  });

  it("posts the unit when one tracker is within its limit: B pays in full, A pays nothing and does not see the day", async () => {
    await withCleanDb(async () => {
      const { a, b, unit } = await twoProjectsOnOneUnit();
      await limit(a.cuid, 0); // over its limit
      await limit(b.cuid, 5);

      const result = await enqueueSerpTasks([unit.id]);

      expect(result).toMatchObject({ enqueued: 1, skippedSpendLimit: 0 });
      expect(enqueueMock).toHaveBeenCalledTimes(1);
      expect(await chargesOf(a.id)).toHaveLength(0);
      const bCharges = await chargesOf(b.id);
      expect(bCharges).toHaveLength(1);
      expect(bCharges[0]!.chargedUsd).toBeCloseTo(PRICE, 8);

      // A's day is withheld, and A's skip is on record.
      expect(await db.select().from(serpDayWithheld)).toEqual([
        expect.objectContaining({
          projectId: a.id,
          serpKeywordId: unit.id,
          date: today(),
        }),
      ]);
      expect(await db.select().from(spendSkips)).toEqual([
        expect.objectContaining({
          projectId: a.id,
          feature: "rank_tracking",
          scope: "project_month",
          units: 1,
        }),
      ]);

      // The result arrives; A's reads show nothing for that day, B's show it.
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: today(),
        items: [{ rank: 1, url: "https://b.de/", domain: "b.de", title: "B" }],
      });
      const read = (projectId?: number) =>
        serpRankingRepo.listBySerpKeywordIdInRange(
          unit.id,
          today(),
          today(),
          projectId,
        );
      expect(await read(a.id)).toHaveLength(0);
      expect(await read(b.id)).toHaveLength(1);
      expect(await read()).toHaveLength(1);
    });
  });

  it("never withholds a day from a project that was charged for it earlier the same day", async () => {
    await withCleanDb(async () => {
      const { a, b, unit } = await twoProjectsOnOneUnit();
      await limit(a.cuid, 5);
      await limit(b.cuid, 5);

      // First check of the day: both pay.
      await enqueueSerpTasks([unit.id]);
      await db.update(serpTaskLog).set({ retrievedAt: new Date() });
      expect(await db.select().from(serpDayWithheld)).toHaveLength(0);

      // A second check the same day, now A is over its limit: B pays alone.
      await limit(a.cuid, 0);
      await enqueueSerpTasks([unit.id]);

      // A paid for the day at the first check, so it must still see it.
      expect(await db.select().from(serpDayWithheld)).toHaveLength(0);
      expect(await chargesOf(a.id)).toHaveLength(1);
    });
  });

  it("shows a project the day once it is charged for it, after an earlier check had withheld it", async () => {
    await withCleanDb(async () => {
      const { a, b, unit } = await twoProjectsOnOneUnit();
      await limit(a.cuid, 0);
      await limit(b.cuid, 5);

      await enqueueSerpTasks([unit.id]);
      expect(await db.select().from(serpDayWithheld)).toHaveLength(1);
      await db.update(serpTaskLog).set({ retrievedAt: new Date() });

      // A's limit is raised and the unit is checked again the same day.
      await limit(a.cuid, 5);
      await enqueueSerpTasks([unit.id]);

      expect(await chargesOf(a.id)).toHaveLength(1);
      expect(await db.select().from(serpDayWithheld)).toHaveLength(0);
    });
  });

  it("does not carry a withheld result forward to later days", async () => {
    await withCleanDb(async () => {
      const { a, b, unit } = await twoProjectsOnOneUnit("low");
      const day = today();
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: day,
        items: [{ rank: 1, url: "https://a.de/", domain: "a.de", title: "A" }],
      });
      await db
        .insert(serpDayWithheld)
        .values({ projectId: a.id, serpKeywordId: unit.id, date: day });

      const breakdown = (projectId: number, domain: string) =>
        getProjectSerpLatestDayBreakdown(projectId, domain, day, day);
      expect((await breakdown(a.id, "a.de")).measuredOn).toBeNull();
      expect((await breakdown(b.id, "b.de")).measuredOn).toBe(day);
      expect(
        await serpMeasurementRepo.listByUnitsInRange([unit.id], day, day, a.id),
      ).toEqual([]);
    });
  });

  it("does not post a unit nobody can pay for, leaves it unstamped and posts it on the first run that fits", async () => {
    await withCleanDb(async () => {
      const { a, b, unit } = await twoProjectsOnOneUnit();
      await limit(a.cuid, 0);
      await limit(b.cuid, 0);

      const skipped = await enqueueSerpTasks([unit.id]);

      expect(skipped).toMatchObject({ enqueued: 0, skippedSpendLimit: 1 });
      expect(enqueueMock).not.toHaveBeenCalled();
      expect(await db.select().from(serpTaskLog)).toHaveLength(0);
      const [row] = await db
        .select()
        .from(serpKeywords)
        .where(eq(serpKeywords.id, unit.id));
      expect(row!.lastEnqueuedAt).toBeNull();
      const skips = await db.select().from(spendSkips);
      expect(skips.map((s) => s.projectId).sort()).toEqual([a.id, b.id].sort());
      expect(skips.every((s) => s.units === 1 && s.occurrences === 1)).toBe(
        true,
      );

      // A second skipped run counts as another occurrence of the same units.
      await enqueueSerpTasks([unit.id]);
      const again = await db.select().from(spendSkips);
      expect(again.every((s) => s.units === 1 && s.occurrences === 2)).toBe(
        true,
      );

      await limit(a.cuid, "inherit");
      await limit(b.cuid, "inherit");
      const posted = await enqueueSerpTasks([unit.id]);
      expect(posted).toMatchObject({ enqueued: 1, skippedSpendLimit: 0 });
      expect(await db.select().from(serpTaskLog)).toHaveLength(1);
    });
  });

  it("refuses nothing on a fresh instance", async () => {
    await withCleanDb(async () => {
      const { a, b, unit } = await twoProjectsOnOneUnit();

      const result = await enqueueSerpTasks([unit.id]);

      expect(result).toMatchObject({ enqueued: 1, skippedSpendLimit: 0 });
      expect(await chargesOf(a.id)).toHaveLength(1);
      expect(await chargesOf(b.id)).toHaveLength(1);
      expect(await db.select().from(spendReservations)).toHaveLength(0);
    });
  });

  it("holds the whole unit back when the instance day limit is reached", async () => {
    await withCleanDb(async () => {
      const { unit } = await twoProjectsOnOneUnit();
      await ensureAdmin();
      await updateInstanceSettings(ADMIN_ID, { "spend.instanceDailyUsd": 0 });

      const result = await enqueueSerpTasks([unit.id]);

      expect(result).toMatchObject({ enqueued: 0, skippedSpendLimit: 1 });
      const skips = await db.select().from(spendSkips);
      expect(skips.every((s) => s.scope === "instance_day")).toBe(true);
    });
  });
});

describeIntegration(
  "a result stored under another date than it was posted",
  () => {
    it("keeps the withheld day hidden under the measured date", async () => {
      await withCleanDb(async () => {
        const { a, b, unit } = await twoProjectsOnOneUnit();
        await limit(a.cuid, 0);
        await limit(b.cuid, 5);
        await enqueueSerpTasks([unit.id]);
        const [logged] = await db.select().from(serpTaskLog);

        // The provider crawled the day before the post is dated by the log row.
        const measuredDate = new Date(Date.now() - 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10);
        const body = {
          tasks: [
            {
              id: logged!.providerTaskId,
              status_code: 20000,
              data: { tag: `run:${unit.id}`, depth: DEFAULT_SERP_DEPTH },
              result: [
                {
                  datetime: `${measuredDate} 23:59:00 +00:00`,
                  items: [
                    {
                      type: "organic",
                      rank_group: 1,
                      url: "https://b.de/",
                      domain: "b.de",
                      title: "B",
                    },
                  ],
                },
              ],
            },
          ],
        };
        const result = await importSerpResult(body, JSON.stringify(body));
        expect(result.ok).toBe(true);

        const withheld = await db
          .select()
          .from(serpDayWithheld)
          .where(
            and(
              eq(serpDayWithheld.projectId, a.id),
              eq(serpDayWithheld.date, measuredDate),
            ),
          );
        expect(withheld).toHaveLength(1);
        const read = (projectId: number) =>
          serpRankingRepo.listBySerpKeywordIdInRange(
            unit.id,
            measuredDate,
            measuredDate,
            projectId,
          );
        expect(await read(a.id)).toHaveLength(0);
        expect(await read(b.id)).toHaveLength(1);
      });
    });
  },
);
