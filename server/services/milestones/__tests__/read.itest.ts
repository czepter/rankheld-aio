import { expect, it } from "vitest";

import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { gscDaily, serpMeasurements } from "#server/db/schema.postgres";

import { ServiceError } from "#server/services/errors";
import type { MilestoneCache } from "#server/services/milestones/cache";
import { getMilestones } from "#server/services/milestones/read";
import {
  makeAnnotation,
  makeDaily,
  makeGscProperty,
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import type { MilestoneKey } from "~~/shared/types/milestones";

const NOW = new Date("2026-07-15T12:00:00.000Z");

const dayOf = (offset: number) =>
  new Date(Date.parse("2026-06-01T00:00:00Z") + offset * 86_400_000)
    .toISOString()
    .slice(0, 10);

/** A cache that keeps nothing, so a test reads the database every time. */
const noCache: MilestoneCache = {
  get: async () => null,
  set: async () => {},
};

const ranking = (date: string, serpKeywordId: number, rank: number) =>
  makeSerpRanking({
    serpKeywordId,
    date,
    items: [
      {
        rank,
        url: "https://example.com/a",
        domain: "example.com",
        title: "A",
      },
    ],
  });

async function track(userId: string, cuid: string, key: MilestoneKey) {
  const { tracks } = await getMilestones(userId, cuid, NOW, noCache);
  return tracks.find((entry) => entry.key === key)!;
}

/** A cache that remembers what was stored and counts the reads. */
function recordingCache() {
  const store = new Map<string, string>();
  const cache: MilestoneCache = {
    get: async (key) => store.get(key) ?? null,
    async set(key, value) {
      store.set(key, value);
    },
  };
  return { cache, store };
}

describeIntegration("getMilestones", () => {
  it("sums Search Console days up to the newest stored day, not to today", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });
      // 2026-06-01 to 2026-07-12 (42 days), day 10 has no row.
      for (let offset = 0; offset < 42; offset += 1) {
        if (offset === 10) continue;
        await makeDaily({
          propertyId: property.id,
          date: dayOf(offset),
          clicks: 10,
          impressions: 100,
        });
      }

      const clicks = await track(user.id, project.cuid, "clicks");
      expect(clicks.state).toBe("ready");
      expect(clicks.series).toHaveLength(42);
      expect(clicks.series[0]).toEqual({ date: "2026-06-01", value: 10 });
      expect(clicks.series.at(-1)).toEqual({ date: "2026-07-12", value: 280 });
      expect(clicks.current).toBe(280);
      expect(clicks.best).toEqual({ date: "2026-07-09", value: 280 });
      // 25 days of data (the gap on 06-11 counts as zero) are there on 06-26.
      expect(
        clicks.levels
          .map((level) => [level.value, level.reachedOn])
          .slice(0, 3),
      ).toEqual([
        [100, "2026-06-10"],
        [250, "2026-06-26"],
        [500, null],
      ]);

      const impressions = await track(user.id, project.cuid, "impressions");
      expect(impressions.current).toBe(2800);
      expect(impressions.levels[0]).toEqual({
        value: 1000,
        reachedOn: "2026-06-10",
      });
    }));

  it("has no Search Console track without a property, and a pending one while the first fetch is open", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const bare = await makeProject({ userId: user.id });
      const queued = await makeProject({ userId: user.id });
      const failed = await makeProject({ userId: user.id });
      await makeGscProperty({
        projectId: queued.id,
        userId: user.id,
        lastSyncStatus: "queued",
      });
      await makeGscProperty({
        projectId: failed.id,
        userId: user.id,
        lastSyncStatus: "failed",
      });

      for (const [cuid, state, issue] of [
        [bare.cuid, "missing", null],
        [queued.cuid, "pending", null],
        [failed.cuid, "pending", "failed"],
      ] as const) {
        for (const key of ["clicks", "impressions"] as const) {
          expect(await track(user.id, cuid, key)).toMatchObject({
            state,
            issue,
            current: null,
            best: null,
            series: [],
          });
        }
      }
    }));

  it("shows zeros from the sync day when a finished sync stored nothing", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeGscProperty({
        projectId: project.id,
        userId: user.id,
        lastSyncStatus: "completed",
        lastSyncAt: new Date("2026-07-10T08:00:00.000Z"),
      });

      const clicks = await track(user.id, project.cuid, "clicks");
      expect(clicks).toMatchObject({ state: "ready", issue: null, current: 0 });
      expect(clicks.series[0]).toEqual({ date: "2026-07-10", value: 0 });
      expect(clicks.series.at(-1)).toEqual({ date: "2026-07-15", value: 0 });
    }));

  it("counts tracked keywords per day and keeps the last known value over a gap", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({
        userId: user.id,
        rootUrl: "https://www.example.com",
      });
      const unit = await makeSerpKeyword({
        keyword: "kaffee",
        normalizedKeyword: "kaffee",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "kaffee",
        normalizedKeyword: "kaffee",
      });
      await ranking("2026-06-20", unit.id, 1);
      await ranking("2026-06-25", unit.id, 8);
      await ranking("2026-07-01", unit.id, 15);

      const top10 = await track(user.id, project.cuid, "top10");
      expect(top10.state).toBe("ready");
      expect(top10.series[0]).toEqual({ date: "2026-06-20", value: 1 });
      expect(top10.series.at(-1)).toEqual({ date: "2026-07-01", value: 0 });
      expect(top10.series).toHaveLength(12);
      // A day without a measurement never reads as zero keywords in the top 10.
      expect(
        top10.series.find((point) => point.date === "2026-06-23")?.value,
      ).toBe(1);
      expect(top10.levels[0]).toEqual({ value: 5, reachedOn: null });
      expect(top10.best).toEqual({ date: "2026-06-20", value: 1 });

      const top1 = await track(user.id, project.cuid, "top1");
      expect(top1.levels[0]).toEqual({ value: 1, reachedOn: "2026-06-20" });
      expect(top1.current).toBe(0);
      expect(top1.best).toEqual({ date: "2026-06-20", value: 1 });
    }));

  it("has no keyword track without tracked keywords, and a pending one without a measurement", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const none = await makeProject({ userId: user.id });
      const waiting = await makeProject({ userId: user.id });
      const unit = await makeSerpKeyword({
        keyword: "tee",
        normalizedKeyword: "tee",
      });
      await makeTrackedKeyword({
        projectId: waiting.id,
        serpKeywordId: unit.id,
        keyword: "tee",
        normalizedKeyword: "tee",
      });

      for (const [cuid, state] of [
        [none.cuid, "missing"],
        [waiting.cuid, "pending"],
      ] as const) {
        for (const key of ["top10", "top1"] as const) {
          expect(await track(user.id, cuid, key)).toMatchObject({
            state,
            series: [],
          });
        }
      }
    }));

  it("flags a keyword track whose measurements gave no usable count", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({
        userId: user.id,
        rootUrl: "https://other.test",
      });
      const unit = await makeSerpKeyword({
        keyword: "tee",
        normalizedKeyword: "tee",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "tee",
        normalizedKeyword: "tee",
      });
      await ranking("2026-07-10", unit.id, 50);
      await db.insert(serpMeasurements).values({
        serpKeywordId: unit.id,
        date: "2026-07-10",
        status: "partial",
        depthRequested: 100,
        pagesRequested: 2,
        pagesOk: 1,
        startedAt: NOW,
        finishedAt: NOW,
      });

      for (const key of ["top10", "top1"] as const) {
        expect(await track(user.id, project.cuid, key)).toMatchObject({
          state: "pending",
          issue: "incomplete",
          series: [],
        });
      }
    }));

  it("does not count a measure dated more than a day ahead", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2026-07-14",
        kind: "measure",
        status: "done",
      });
      await makeAnnotation({
        projectId: project.id,
        userId: user.id,
        date: "2027-06-01",
        kind: "measure",
        status: "done",
      });

      const measures = await track(user.id, project.cuid, "measures");
      expect(measures.current).toBe(1);
      expect(measures.series.at(-1)!.date).toBe("2026-07-15");
    }));

  it("counts finished measures of the project on the day they were done, whoever made them", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const other = await makeUser();
      const project = await makeProject({ userId: user.id });
      const make = (
        userId: string,
        date: string,
        status: string,
        kind = "measure",
      ) =>
        makeAnnotation({
          projectId: project.id,
          userId,
          date,
          kind,
          status,
        });
      await make(user.id, "2026-07-10", "done");
      await make(user.id, "2026-07-12", "done");
      await make(user.id, "2026-07-13", "planned");
      await make(user.id, "2026-07-11", "done", "note");
      await make(other.id, "2026-07-11", "done");

      const measures = await track(user.id, project.cuid, "measures");
      expect(measures.state).toBe("ready");
      expect(measures.series[0]).toEqual({ date: "2026-07-10", value: 1 });
      expect(measures.series.at(-1)).toEqual({ date: "2026-07-15", value: 3 });
      expect(measures.series).toHaveLength(6);
      expect(measures.levels[0]).toEqual({
        value: 1,
        reachedOn: "2026-07-10",
      });
      expect(measures.levels[1]).toEqual({ value: 5, reachedOn: null });
    }));

  it("is a zero for a project with nothing done", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const measures = await track(user.id, project.cuid, "measures");
      expect(measures).toMatchObject({
        state: "ready",
        current: 0,
        best: { date: "2026-07-15", value: 0 },
      });
      expect(measures.series).toEqual([{ date: "2026-07-15", value: 0 }]);
    }));

  it("answers 404 for a project of someone else", () =>
    withCleanDb(async () => {
      const owner = await makeUser();
      const stranger = await makeUser();
      const project = await makeProject({ userId: owner.id });
      await expect(
        getMilestones(stranger.id, project.cuid, NOW, noCache),
      ).rejects.toBeInstanceOf(ServiceError);
    }));

  it("serves the Search Console series from the cache until a newer day is stored", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
      });
      const { cache, store } = recordingCache();
      const clicks = async () =>
        (await getMilestones(user.id, project.cuid, NOW, cache)).tracks[0]!;

      expect((await clicks()).current).toBe(10);
      expect(store.size).toBe(1);
      const [firstKey, payload] = [...store][0]!;
      // The stored copy answers: the cached series is returned as it is.
      store.set(firstKey, payload.replace('"value":10', '"value":11'));
      expect((await clicks()).current).toBe(11);

      await makeDaily({
        propertyId: property.id,
        date: "2026-07-02",
        clicks: 5,
      });
      expect((await clicks()).current).toBe(15);
      expect(store.size).toBe(2);
    }));

  it("serves the keyword series from the cache until a newer ranking is stored", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({
        userId: user.id,
        rootUrl: "https://www.example.com",
      });
      const unit = await makeSerpKeyword({
        keyword: "kaffee",
        normalizedKeyword: "kaffee",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "kaffee",
        normalizedKeyword: "kaffee",
      });
      await ranking("2026-07-10", unit.id, 3);
      const { cache, store } = recordingCache();
      const top10 = async () =>
        (await getMilestones(user.id, project.cuid, NOW, cache)).tracks[2]!;

      expect((await top10()).current).toBe(1);
      expect(store.size).toBe(1);
      await top10();
      expect(store.size).toBe(1);

      await ranking("2026-07-12", unit.id, 20);
      expect((await top10()).current).toBe(0);
      expect(store.size).toBe(2);
    }));

  it("serves new Search Console figures of the newest day after a same-day re-sync", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
      });
      const { cache, store } = recordingCache();
      const clicks = async () =>
        (await getMilestones(user.id, project.cuid, NOW, cache)).tracks[0]!;

      expect((await clicks()).current).toBe(10);
      await db
        .update(gscDaily)
        .set({ clicks: 30, fetchedAt: new Date("2026-07-15T09:00:00.000Z") })
        .where(eq(gscDaily.projectGscPropertyId, property.id));
      expect((await clicks()).current).toBe(30);
      expect(store.size).toBe(2);
    }));

  it("serves the rankings that land later the same day", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({
        userId: user.id,
        rootUrl: "https://www.example.com",
      });
      const units = [];
      for (const word of ["a", "b"]) {
        const unit = await makeSerpKeyword({
          keyword: word,
          normalizedKeyword: word,
        });
        await makeTrackedKeyword({
          projectId: project.id,
          serpKeywordId: unit.id,
          keyword: word,
          normalizedKeyword: word,
        });
        units.push(unit);
      }
      await ranking("2026-07-14", units[0]!.id, 3);
      await ranking("2026-07-14", units[1]!.id, 4);
      await ranking("2026-07-15", units[0]!.id, 3);
      const { cache, store } = recordingCache();
      const top10 = async () =>
        (await getMilestones(user.id, project.cuid, NOW, cache)).tracks[2]!;

      // The second keyword has no result for today yet: the day is a gap.
      expect((await top10()).current).toBe(2);
      await ranking("2026-07-15", units[1]!.id, 40);
      expect((await top10()).current).toBe(1);
      expect(store.size).toBe(2);
    }));

  it("computes when the cache fails", () =>
    withCleanDb(async () => {
      const user = await makeUser();
      const project = await makeProject({ userId: user.id });
      const property = await makeGscProperty({
        projectId: project.id,
        userId: user.id,
      });
      await makeDaily({
        propertyId: property.id,
        date: "2026-07-01",
        clicks: 10,
      });
      const broken: MilestoneCache = {
        get: async () => {
          throw new Error("redis down");
        },
        set: async () => {
          throw new Error("redis down");
        },
      };
      const { tracks } = await getMilestones(
        user.id,
        project.cuid,
        NOW,
        broken,
      );
      expect(tracks[0]!.current).toBe(10);
    }));
});
