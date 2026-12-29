import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProviderError } from "#server/services/provider/errors";
import type { PendingVolumeUnitRow } from "#server/repositories/serp-keyword.repo";
import type { VolumeFetchInput } from "#server/workers/lib/serp/provider";
import { buildVolumeTaskPostBody } from "#server/workers/lib/serp/dataforseo";
import {
  VOLUME_BATCH_SIZE,
  VOLUME_INFLIGHT_TTL_SECONDS,
  groupAndChunkVolumeUnits,
  processSerpVolumeEnqueue,
  redisVolumeInFlightClaims,
  volumeFreshSince,
  volumeInFlightKey,
  type VolumeInFlightClaims,
  type VolumeInFlightUnit,
} from "../serp-volume-enqueue";

const mocks = vi.hoisted(() => ({
  recordPostedVolumeTasks: vi.fn(async () => {}),
  recordUnconfirmedVolumeBatch: vi.fn(async () => {}),
  createSkipCollector: vi.fn(() => ({
    countUnit: vi.fn(),
    add: vi.fn(),
    flush: vi.fn(async () => {}),
  })),
  deferToFollowUp: vi.fn(
    async (_queue: string, ids: readonly number[]) => ids.length,
  ),
  pipelineSet: vi.fn(),
  pipelineExec: vi.fn(),
  redisDel: vi.fn(async () => 0),
  getRedis: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));
vi.mock("#server/infra/redis", () => ({
  getRedis: mocks.getRedis,
}));
vi.mock("#server/services/provider/task-ledger", () => ({
  recordPostedVolumeTasks: mocks.recordPostedVolumeTasks,
  recordUnconfirmedVolumeBatch: mocks.recordUnconfirmedVolumeBatch,
}));
vi.mock("#server/services/serp/enqueue-spend", () => ({
  createSkipCollector: mocks.createSkipCollector,
}));
vi.mock("#server/services/serp/follow-up", () => ({
  deferToFollowUp: mocks.deferToFollowUp,
}));

function makeInMemoryClaims(): {
  claims: VolumeInFlightClaims;
  held: Set<string>;
} {
  const held = new Set<string>();
  const claims: VolumeInFlightClaims = {
    async claim<T extends VolumeInFlightUnit>(
      units: readonly T[],
    ): Promise<T[]> {
      const claimed: T[] = [];
      for (const unit of units) {
        const key = volumeInFlightKey(unit);
        if (held.has(key)) continue;
        held.add(key);
        claimed.push(unit);
      }
      return claimed;
    },
    async release(units: readonly VolumeInFlightUnit[]): Promise<void> {
      for (const unit of units) {
        held.delete(volumeInFlightKey(unit));
      }
    },
  };
  return { claims, held };
}

function admitAllPlanBatch(inputs: readonly VolumeFetchInput[]) {
  return Promise.resolve({
    postable: [...inputs],
    payersByGroup: new Map(),
    markPosted: vi.fn(),
    settle: vi.fn(async () => {}),
    finish: vi.fn(async () => {}),
  });
}

function makeUnit(
  id: number,
  normalizedKeyword: string,
  locationCode = 2276,
  languageCode = "de",
): PendingVolumeUnitRow {
  return {
    normalizedKeyword,
    locationCode,
    languageCode,
    serpKeywordIds: [id],
  };
}

describe("processSerpVolumeEnqueue", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("invalid Google Ads keyword filtering", () => {
    it("never posts invalid keywords and records monthly null sentinels for them", async () => {
      const valid = makeUnit(1, "seo tool");
      const withComma = makeUnit(2, "seo, tool");
      const withEmoji = makeUnit(3, "seo 🔥");
      const tooLong = makeUnit(4, "a".repeat(81));
      const tooManyWords = makeUnit(
        5,
        "one two three four five six seven eight nine ten eleven",
      );

      const recordEmptySearchVolumes = vi.fn(async () => {});
      const enqueueVolumeDetailed = vi.fn(
        async (inputs: VolumeFetchInput[]) => ({
          tasks: [
            {
              providerTaskId: "task-1",
              costUsd: 0.06,
              locationCode: 2276,
              languageCode: "de",
              keywords: inputs.map((i) => i.keyword),
            },
          ],
          rejected: [],
        }),
      );
      const { claims } = makeInMemoryClaims();

      const result = await processSerpVolumeEnqueue(
        { data: {} },
        {
          selectPendingVolumeUnits: async () => [
            valid,
            withComma,
            withEmoji,
            tooLong,
            tooManyWords,
          ],
          recordEmptySearchVolumes,
          planBatch: admitAllPlanBatch,
          inFlightClaims: claims,
          provider: {
            enqueueVolume: vi.fn(),
            enqueueVolumeDetailed,
          },
        },
      );

      expect(result).toEqual({ enqueued: 1, unconfirmed: 0, deferred: 0 });
      expect(recordEmptySearchVolumes).toHaveBeenCalledTimes(1);
      expect(recordEmptySearchVolumes).toHaveBeenCalledWith([
        withComma,
        withEmoji,
        tooLong,
        tooManyWords,
      ]);
      expect(enqueueVolumeDetailed).toHaveBeenCalledTimes(1);
      expect(enqueueVolumeDetailed).toHaveBeenCalledWith([
        { keyword: "seo tool", locationCode: 2276, languageCode: "de" },
      ]);
    });

    it("skips provider and spend guard entirely when all pending units are invalid", async () => {
      const invalid = [makeUnit(1, "bad!keyword"), makeUnit(2, "bad?keyword")];
      const recordEmptySearchVolumes = vi.fn(async () => {});
      const planBatch = vi.fn(admitAllPlanBatch);
      const enqueueVolumeDetailed = vi.fn();
      const { claims } = makeInMemoryClaims();

      const result = await processSerpVolumeEnqueue(
        { data: {} },
        {
          selectPendingVolumeUnits: async () => invalid,
          recordEmptySearchVolumes,
          planBatch,
          inFlightClaims: claims,
          provider: {
            enqueueVolume: vi.fn(),
            enqueueVolumeDetailed,
          },
        },
      );

      expect(result).toEqual({ enqueued: 0, unconfirmed: 0, deferred: 0 });
      expect(recordEmptySearchVolumes).toHaveBeenCalledWith(invalid);
      expect(planBatch).not.toHaveBeenCalled();
      expect(enqueueVolumeDetailed).not.toHaveBeenCalled();
    });
  });

  describe("market-first grouping and chunking", () => {
    it("packs >1,000 interleaved multi-market units into the minimum number of $0.06 tasks", async () => {
      // 1,200 DE + 800 US + 500 GB interleaved = 2,500 units.
      // Flat unsorted 1,000-element slicing produced 3 chunks × 3 markets = 9 tasks ($0.54).
      // Market-first grouping produces ceil(1200/1000) + ceil(800/1000) + ceil(500/1000) = 4 tasks ($0.24).
      const units: PendingVolumeUnitRow[] = [];
      let nextId = 1;
      for (let i = 0; i < 1200; i++) {
        units.push(makeUnit(nextId++, `de kw ${i}`, 2276, "de"));
        if (i < 800) units.push(makeUnit(nextId++, `us kw ${i}`, 2840, "en"));
        if (i < 500) units.push(makeUnit(nextId++, `gb kw ${i}`, 2826, "en"));
      }

      const postedBodies: Record<string, unknown>[] = [];
      const enqueueVolumeDetailed = vi.fn(
        async (inputs: VolumeFetchInput[]) => {
          const body = buildVolumeTaskPostBody(inputs, null);
          postedBodies.push(...body);
          return {
            tasks: body.map((group, idx) => ({
              providerTaskId: `task-${postedBodies.length}-${idx}`,
              costUsd: 0.06,
              locationCode: group.location_code as number,
              languageCode: group.language_code as string,
              keywords: group.keywords as string[],
            })),
            rejected: [],
          };
        },
      );
      const { claims } = makeInMemoryClaims();

      const result = await processSerpVolumeEnqueue(
        { data: {} },
        {
          selectPendingVolumeUnits: async () => units,
          recordEmptySearchVolumes: vi.fn(async () => {}),
          planBatch: admitAllPlanBatch,
          inFlightClaims: claims,
          provider: {
            enqueueVolume: vi.fn(),
            enqueueVolumeDetailed,
          },
        },
      );

      expect(result).toEqual({ enqueued: 2500, unconfirmed: 0, deferred: 0 });
      expect(postedBodies).toHaveLength(4);
      expect(
        postedBodies.map((task) => ({
          location: task.location_code,
          language: task.language_code,
          count: (task.keywords as string[]).length,
        })),
      ).toEqual([
        { location: 2276, language: "de", count: 1000 },
        { location: 2276, language: "de", count: 200 },
        { location: 2840, language: "en", count: 800 },
        { location: 2826, language: "en", count: 500 },
      ]);
      expect(
        postedBodies.every(
          (task) => (task.keywords as string[]).length <= VOLUME_BATCH_SIZE,
        ),
      ).toBe(true);
    });

    it("groups 2 interleaved markets of 750 keywords each into 2 tasks instead of 4", () => {
      const units: PendingVolumeUnitRow[] = [];
      for (let i = 0; i < 750; i++) {
        units.push(makeUnit(i * 2 + 1, `de ${i}`, 2276, "de"));
        units.push(makeUnit(i * 2 + 2, `en ${i}`, 2840, "en"));
      }

      const batches = groupAndChunkVolumeUnits(units, VOLUME_BATCH_SIZE);

      expect(batches).toHaveLength(2);
      expect(batches[0]).toHaveLength(750);
      expect(batches[1]).toHaveLength(750);
      expect(batches[0]!.every((u) => u.locationCode === 2276)).toBe(true);
      expect(batches[1]!.every((u) => u.locationCode === 2840)).toBe(true);
    });
  });

  describe("in-flight deduplication", () => {
    it("prevents double-posting when two jobs run concurrently for the same units", async () => {
      const units = [makeUnit(1, "seo tool"), makeUnit(2, "rank tracker")];
      const { claims, held } = makeInMemoryClaims();
      const enqueueVolumeDetailed = vi.fn(
        async (inputs: VolumeFetchInput[]) => {
          await Promise.resolve();
          return {
            tasks: [
              {
                providerTaskId: "task-1",
                costUsd: 0.06,
                locationCode: 2276,
                languageCode: "de",
                keywords: inputs.map((i) => i.keyword),
              },
            ],
            rejected: [],
          };
        },
      );

      const deps = {
        selectPendingVolumeUnits: async () => units,
        recordEmptySearchVolumes: vi.fn(async () => {}),
        planBatch: admitAllPlanBatch,
        inFlightClaims: claims,
        provider: {
          enqueueVolume: vi.fn(),
          enqueueVolumeDetailed,
        },
      };

      const [first, second] = await Promise.all([
        processSerpVolumeEnqueue(
          { data: { triggeredBy: "keyword-added" } },
          deps,
        ),
        processSerpVolumeEnqueue({ data: { triggeredBy: "cron" } }, deps),
      ]);

      expect(first.enqueued + second.enqueued).toBe(2);
      expect([first.enqueued, second.enqueued].sort()).toEqual([0, 2]);
      expect(enqueueVolumeDetailed).toHaveBeenCalledTimes(1);
      expect(held.size).toBe(2);
    });

    it("clears in-flight claims on definite non-billed failure so retries succeed", async () => {
      const units = [makeUnit(1, "seo tool")];
      const { claims, held } = makeInMemoryClaims();
      const enqueueVolumeDetailed = vi
        .fn()
        .mockRejectedValueOnce(
          new ProviderError("provider_failed", "400 bad request", 40501, false),
        )
        .mockResolvedValueOnce({
          tasks: [
            {
              providerTaskId: "task-retry",
              costUsd: 0.06,
              locationCode: 2276,
              languageCode: "de",
              keywords: ["seo tool"],
            },
          ],
          rejected: [],
        });

      const deps = {
        selectPendingVolumeUnits: async () => units,
        recordEmptySearchVolumes: vi.fn(async () => {}),
        planBatch: admitAllPlanBatch,
        inFlightClaims: claims,
        provider: {
          enqueueVolume: vi.fn(),
          enqueueVolumeDetailed,
        },
      };

      await expect(
        processSerpVolumeEnqueue({ data: {} }, deps),
      ).rejects.toThrow();
      expect(held.size).toBe(0);

      const retried = await processSerpVolumeEnqueue({ data: {} }, deps);
      expect(retried).toEqual({ enqueued: 1, unconfirmed: 0, deferred: 0 });
      expect(enqueueVolumeDetailed).toHaveBeenCalledTimes(2);
      expect(held.size).toBe(1);
    });

    it("keeps claims on possiblyBilled timeout and leaves deferred batches unclaimed", async () => {
      const deUnit = makeUnit(1, "de kw", 2276, "de");
      const usUnit = makeUnit(2, "us kw", 2840, "en");
      const { claims, held } = makeInMemoryClaims();

      const enqueueVolumeDetailed = vi
        .fn()
        .mockRejectedValueOnce(
          new ProviderError("provider_timeout", "timed out", null, true),
        );

      const result = await processSerpVolumeEnqueue(
        { data: {} },
        {
          selectPendingVolumeUnits: async () => [deUnit, usUnit],
          recordEmptySearchVolumes: vi.fn(async () => {}),
          planBatch: admitAllPlanBatch,
          inFlightClaims: claims,
          provider: {
            enqueueVolume: vi.fn(),
            enqueueVolumeDetailed,
          },
        },
      );

      expect(result).toEqual({ enqueued: 0, unconfirmed: 1, deferred: 1 });
      expect(held.has(volumeInFlightKey(deUnit))).toBe(true);
      expect(held.has(volumeInFlightKey(usUnit))).toBe(false);
    });

    it("releases claims when spend guard or provider refuses a batch", async () => {
      const units = [makeUnit(1, "seo tool")];
      const { claims, held } = makeInMemoryClaims();

      // Spend limit skips the batch
      const spendSkipped = await processSerpVolumeEnqueue(
        { data: {} },
        {
          selectPendingVolumeUnits: async () => units,
          recordEmptySearchVolumes: vi.fn(async () => {}),
          planBatch: async () => ({
            postable: [],
            payersByGroup: new Map(),
            markPosted: vi.fn(),
            settle: vi.fn(async () => {}),
            finish: vi.fn(async () => {}),
          }),
          inFlightClaims: claims,
          provider: {
            enqueueVolume: vi.fn(),
            enqueueVolumeDetailed: vi.fn(),
          },
        },
      );
      expect(spendSkipped).toEqual({
        enqueued: 0,
        unconfirmed: 0,
        deferred: 0,
      });
      expect(held.size).toBe(0);

      // Provider refuses the group (empty balance 40210)
      await expect(
        processSerpVolumeEnqueue(
          { data: {} },
          {
            selectPendingVolumeUnits: async () => units,
            recordEmptySearchVolumes: vi.fn(async () => {}),
            planBatch: admitAllPlanBatch,
            inFlightClaims: claims,
            provider: {
              enqueueVolume: vi.fn(),
              enqueueVolumeDetailed: async () => ({
                tasks: [],
                rejected: [{ keywords: ["seo tool"], statusCode: 40210 }],
              }),
            },
          },
        ),
      ).rejects.toThrow();
      expect(held.size).toBe(0);
    });
  });

  describe("redisVolumeInFlightClaims", () => {
    it("claims with SET EX 21600 NX, filters duplicates, and deletes on release", async () => {
      mocks.pipelineSet.mockReturnThis();
      mocks.pipelineExec.mockResolvedValueOnce([
        [null, "OK"],
        [null, null],
      ]);
      mocks.getRedis.mockReturnValue({
        pipeline: () => ({
          set: mocks.pipelineSet,
          exec: mocks.pipelineExec,
        }),
        del: mocks.redisDel,
      });

      const a = makeUnit(1, "seo tool", 2276, "de");
      const b = makeUnit(2, "site:example.com", 2276, "de");

      const claimed = await redisVolumeInFlightClaims.claim([a, b]);

      expect(claimed).toEqual([a]);
      expect(mocks.pipelineSet).toHaveBeenNthCalledWith(
        1,
        "serp:volume:inflight:2276:de:seo tool",
        "1",
        "EX",
        VOLUME_INFLIGHT_TTL_SECONDS,
        "NX",
      );
      expect(mocks.pipelineSet).toHaveBeenNthCalledWith(
        2,
        "serp:volume:inflight:2276:de:site:example.com",
        "1",
        "EX",
        VOLUME_INFLIGHT_TTL_SECONDS,
        "NX",
      );

      await redisVolumeInFlightClaims.release([a]);
      expect(mocks.redisDel).toHaveBeenCalledWith(
        "serp:volume:inflight:2276:de:seo tool",
      );
    });

    it("falls back gracefully when Redis is unavailable", async () => {
      mocks.getRedis.mockImplementation(() => {
        throw new Error("Redis connection refused");
      });

      const units = [makeUnit(1, "seo tool"), makeUnit(2, "rank tracker")];
      const claimed = await redisVolumeInFlightClaims.claim(units);
      expect(claimed).toEqual(units);

      await expect(
        redisVolumeInFlightClaims.release(units),
      ).resolves.toBeUndefined();
    });
  });

  describe("Google Ads dataset freshness gating", () => {
    it("turns date_update into a UTC midnight cutoff and clamps future clock skew", () => {
      const now = new Date("2026-12-28T06:00:00.000Z");
      expect(
        volumeFreshSince(
          {
            actualData: true,
            dateUpdate: "2026-12-10",
            lastYear: 2026,
            lastMonth: 11,
          },
          now,
        ),
      ).toEqual(new Date("2026-12-10T00:00:00.000Z"));

      // Future date_update is clamped to today 00:00 UTC so freshly fetched rows
      // cannot fall behind freshSince and loop.
      expect(
        volumeFreshSince(
          {
            actualData: true,
            dateUpdate: "2026-12-29",
            lastYear: 2026,
            lastMonth: 11,
          },
          now,
        ),
      ).toEqual(new Date("2026-12-28T00:00:00.000Z"));

      expect(
        volumeFreshSince(
          {
            actualData: false,
            dateUpdate: "2026-12-10",
            lastYear: 2026,
            lastMonth: 11,
          },
          now,
        ),
      ).toBeUndefined();

      expect(
        volumeFreshSince(
          {
            actualData: true,
            dateUpdate: "2026-02-31",
            lastYear: null,
            lastMonth: null,
          },
          now,
        ),
      ).toBeUndefined();

      expect(
        volumeFreshSince(
          {
            actualData: true,
            dateUpdate: null,
            lastYear: null,
            lastMonth: null,
          },
          now,
        ),
      ).toBeUndefined();
    });

    it("passes date_update as freshSince on scheduled runs", async () => {
      const selectPending = vi.fn(async () => []);
      const fetchVolumeStatus = vi.fn(async () => ({
        actualData: true,
        dateUpdate: "2026-12-10",
        lastYear: 2026,
        lastMonth: 11,
      }));

      await processSerpVolumeEnqueue(
        { data: { triggeredBy: "daily-cron" } },
        {
          selectPendingVolumeUnits: selectPending,
          provider: {
            enqueueVolume: vi.fn(),
            fetchVolumeStatus,
          },
        },
      );

      expect(fetchVolumeStatus).toHaveBeenCalledTimes(1);
      expect(selectPending).toHaveBeenCalledWith(
        undefined,
        new Date("2026-12-10T00:00:00.000Z"),
      );
    });

    it("skips scheduled runs when date_update is missing instead of falling back to month start", async () => {
      const selectPending = vi.fn(async () => [makeUnit(1, "seo tool")]);
      const enqueueVolumeDetailed = vi.fn();

      const result = await processSerpVolumeEnqueue(
        { data: { triggeredBy: "daily-cron" } },
        {
          selectPendingVolumeUnits: selectPending,
          planBatch: admitAllPlanBatch,
          provider: {
            enqueueVolume: vi.fn(),
            enqueueVolumeDetailed,
            fetchVolumeStatus: async () => ({
              actualData: true,
              dateUpdate: null,
              lastYear: 2026,
              lastMonth: 11,
            }),
          },
        },
      );

      expect(result).toEqual({ enqueued: 0, unconfirmed: 0, deferred: 0 });
      expect(selectPending).not.toHaveBeenCalled();
      expect(enqueueVolumeDetailed).not.toHaveBeenCalled();
    });

    it("skips scheduled runs when Google Ads actualData is false", async () => {
      const selectPending = vi.fn(async () => [makeUnit(1, "seo tool")]);
      const enqueueVolumeDetailed = vi.fn();

      const result = await processSerpVolumeEnqueue(
        { data: { triggeredBy: "daily-cron" } },
        {
          selectPendingVolumeUnits: selectPending,
          planBatch: admitAllPlanBatch,
          provider: {
            enqueueVolume: vi.fn(),
            enqueueVolumeDetailed,
            fetchVolumeStatus: async () => ({
              actualData: false,
              dateUpdate: "2026-12-10",
              lastYear: 2026,
              lastMonth: 11,
            }),
          },
        },
      );

      expect(result).toEqual({ enqueued: 0, unconfirmed: 0, deferred: 0 });
      expect(selectPending).not.toHaveBeenCalled();
      expect(enqueueVolumeDetailed).not.toHaveBeenCalled();
    });

    it("uses epoch freshness (first-fetch only) for explicit on-add serpKeywordIds instead of month start", async () => {
      const selectPending = vi.fn(async () => []);
      const fetchVolumeStatus = vi.fn();

      await processSerpVolumeEnqueue(
        { data: { serpKeywordIds: [42] } },
        {
          selectPendingVolumeUnits: selectPending,
          provider: {
            enqueueVolume: vi.fn(),
            fetchVolumeStatus,
          },
        },
      );

      expect(fetchVolumeStatus).not.toHaveBeenCalled();
      expect(selectPending).toHaveBeenCalledWith([42], new Date(0));
    });

    it("checks fetchVolumeStatus for deferred follow-up jobs with serpKeywordIds", async () => {
      const selectPending = vi.fn(async () => []);
      const fetchVolumeStatus = vi.fn(async () => ({
        actualData: true,
        dateUpdate: "2026-12-10",
        lastYear: 2026,
        lastMonth: 11,
      }));

      await processSerpVolumeEnqueue(
        { data: { serpKeywordIds: [42], followUp: 1 } },
        {
          selectPendingVolumeUnits: selectPending,
          provider: {
            enqueueVolume: vi.fn(),
            fetchVolumeStatus,
          },
        },
      );

      expect(fetchVolumeStatus).toHaveBeenCalledTimes(1);
      expect(selectPending).toHaveBeenCalledWith(
        [42],
        new Date("2026-12-10T00:00:00.000Z"),
      );
    });

    it("propagates fetchVolumeStatus failures instead of falling back to stale monthStart", async () => {
      const selectPending = vi.fn(async () => []);

      await expect(
        processSerpVolumeEnqueue(
          { data: { triggeredBy: "daily-cron" } },
          {
            selectPendingVolumeUnits: selectPending,
            provider: {
              enqueueVolume: vi.fn(),
              fetchVolumeStatus: async () => {
                throw new ProviderError("provider_unavailable", "timeout");
              },
            },
          },
        ),
      ).rejects.toThrow();

      expect(selectPending).not.toHaveBeenCalled();
    });
  });
});
