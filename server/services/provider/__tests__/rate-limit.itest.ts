import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { getRedis } from "#server/infra/redis";
import {
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import {
  fetchAdsKeywordIdeas,
  fetchAdsSearchVolume,
} from "../calls/keyword-research";
import {
  ADS_LIVE_REQUESTS_PER_MINUTE,
  takeAdsLiveSlot,
  takeSlidingWindowSlot,
} from "../rate-limit";

const WINDOW = { limit: 12, windowMs: 60_000 };
const KEY = "provider:ratelimit:test-window";

let sentPaths: string[] = [];
const transport: DataForSeoTransport = async (request) => {
  const path = new URL(request.url).pathname;
  sentPaths.push(path);
  const body = (JSON.parse(request.body ?? "[]") as Record<string, unknown>[])[0]!;
  const keywords = body.keywords as string[];
  return {
    status: 200,
    json: {
      status_code: 20000,
      cost: 0.09,
      tasks: [
        {
          id: `t-${sentPaths.length}`,
          status_code: 20000,
          cost: 0.09,
          result: keywords.map((keyword) => ({
            keyword,
            search_volume: 10,
            cpc: 0.5,
            competition_index: 20,
          })),
        },
      ],
    },
  };
};

const saved = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

async function clearRedis() {
  const redis = getRedis();
  const keys = await redis.keys("provider:*");
  if (keys.length > 0) await redis.del(...keys);
}

beforeEach(async () => {
  sentPaths = [];
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(transport);
  await clearRedis();
});

afterEach(() => {
  vi.restoreAllMocks();
  setDataForSeoTransport(null);
  for (const [name, value] of [
    ["DATAFORSEO_LOGIN", saved.login],
    ["DATAFORSEO_PASSWORD", saved.password],
  ] as const) {
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
  }
});

describeIntegration("provider request limit (N1)", () => {
  describe("the sliding window", () => {
    it("lets 12 through in a minute, not the 23 a refilling bucket allows", async () => {
      const results = [];
      // 12 at the start of the minute, then one more every 2 seconds until the
      // minute is nearly over: a token bucket that starts full refills 12 tokens
      // in that time and lets 23 through.
      for (let i = 0; i < 12; i += 1) results.push(await takeSlidingWindowSlot(KEY, WINDOW, 1_000_000 + i));
      for (let i = 1; i <= 29; i += 1) {
        results.push(await takeSlidingWindowSlot(KEY, WINDOW, 1_000_000 + i * 2_000));
      }
      // 12 at once, then the first of them leaves the window after 60 s.
      expect(results.filter((r) => r.allowed)).toHaveLength(12);
    });

    it("frees a slot only once the window has passed, and says when", async () => {
      for (let i = 0; i < 12; i += 1) await takeSlidingWindowSlot(KEY, WINDOW, 5_000_000);
      const refused = await takeSlidingWindowSlot(KEY, WINDOW, 5_030_000);
      expect(refused).toEqual({ allowed: false, retryAfterMs: 30_001 });
      // At exactly 60 s a window that counts both of its ends still holds 13.
      expect((await takeSlidingWindowSlot(KEY, WINDOW, 5_060_000)).allowed).toBe(false);
      expect((await takeSlidingWindowSlot(KEY, WINDOW, 5_060_001)).allowed).toBe(true);
    });

    it("never lets more than 12 through in any 60 seconds, for random request times", async () => {
      // A fixed seed: the same arrivals every run.
      let seed = 20261212;
      const next = () => {
        seed = (seed * 1_664_525 + 1_013_904_223) % 4_294_967_296;
        return seed / 4_294_967_296;
      };
      let now = 9_000_000;
      const allowed: number[] = [];
      for (let i = 0; i < 400; i += 1) {
        // Bursts and pauses: 0 to 9 seconds apart.
        now += Math.floor(next() * next() * 9_000);
        if ((await takeSlidingWindowSlot(KEY, WINDOW, now)).allowed) allowed.push(now);
      }
      expect(allowed.length).toBeGreaterThan(12);
      for (let i = 0; i < allowed.length; i += 1) {
        const inWindow = allowed.filter((t) => t >= allowed[i]! && t <= allowed[i]! + 60_000);
        expect(inWindow.length).toBeLessThanOrEqual(12);
      }
    });

    it("lets two parallel requests not both take the last slot", async () => {
      for (let i = 0; i < 11; i += 1) await takeSlidingWindowSlot(KEY, WINDOW, 7_000_000);
      const both = await Promise.all([
        takeSlidingWindowSlot(KEY, WINDOW, 7_000_000),
        takeSlidingWindowSlot(KEY, WINDOW, 7_000_000),
      ]);
      expect(both.filter((r) => r.allowed)).toHaveLength(1);
    });

    it("answers provider_busy with a retry time, and a Redis failure with provider_throttle_unavailable", async () => {
      for (let i = 0; i < ADS_LIVE_REQUESTS_PER_MINUTE; i += 1) await takeAdsLiveSlot();
      await expect(takeAdsLiveSlot()).rejects.toMatchObject({
        statusCode: 429,
        data: { code: "provider_busy" },
      });
      vi.spyOn(getRedis(), "eval").mockRejectedValue(new Error("connection lost"));
      await expect(takeAdsLiveSlot()).rejects.toMatchObject({
        statusCode: 503,
        data: { code: "provider_throttle_unavailable" },
      });
    });
  });

  describe("every caller of a Google Ads call is covered", () => {
    const ctx = (owner: string, cuid: string) => ({
      actor: owner,
      projectCuid: cuid,
      feature: "keyword_research" as const,
    });
    const volume = (n: number) => ({
      keywords: [`keyword ${n}`],
      locationCode: 2276,
      languageCode: "de",
    });

    it("sends 12 volume requests in a minute when called directly, and holds the 13th back unsent", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        const project = await makeProject({ userId: owner.id });
        for (let i = 0; i < 12; i += 1) {
          await fetchAdsSearchVolume(ctx(owner.id, project.cuid), volume(i));
        }
        await expect(
          fetchAdsSearchVolume(ctx(owner.id, project.cuid), volume(12)),
        ).rejects.toMatchObject({ statusCode: 429, data: { code: "provider_busy" } });
        expect(sentPaths).toHaveLength(12);
        // The ideas endpoint shares the same account budget.
        await expect(
          fetchAdsKeywordIdeas(ctx(owner.id, project.cuid), {
            keyword: "hochzeit",
            locationCode: 2276,
            languageCode: "de",
          }),
        ).rejects.toMatchObject({ data: { code: "provider_busy" } });
        expect(sentPaths).toHaveLength(12);
      });
    });

    it("takes no slot for an answer the cache holds, and leaves nothing reserved or locked when it refuses", async () => {
      await withCleanDb(async () => {
        const owner = await makeUser();
        const project = await makeProject({ userId: owner.id });
        for (let i = 0; i < 12; i += 1) {
          await fetchAdsSearchVolume(ctx(owner.id, project.cuid), volume(i));
        }
        // Cached repeats pass although the minute is used up.
        const repeat = await fetchAdsSearchVolume(ctx(owner.id, project.cuid), volume(3));
        expect(repeat.cached).toBe(true);
        const locksBefore = await getRedis().keys("provider:lock:*");
        await expect(
          fetchAdsSearchVolume(ctx(owner.id, project.cuid), volume(99)),
        ).rejects.toMatchObject({ data: { code: "provider_busy" } });
        expect(await getRedis().keys("provider:lock:*")).toEqual(locksBefore);
        expect(sentPaths).toHaveLength(12);
      });
    });
  });
});
