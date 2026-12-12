import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "#server/db";
import {
  providerActualDaily,
  providerCharges,
  providerCostDaily,
  providerCostEntries,
  providerResponseCache,
  projects,
} from "#server/db/schema.postgres";
import { getRedis } from "#server/infra/redis";
import {
  DATAFORSEO_LIVE_TIMEOUT_MS,
  DataForSeoTransportError,
  setDataForSeoTransport,
  type DataForSeoTransport,
} from "#server/infra/provider/dataforseo-http";
import { asSystem } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import { ageAnswers } from "#server/test/age-answers";
import { makeProject, makeUser } from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

import { POSSIBLY_BILLED_TTL_SECONDS, lockTtlSecondsFor } from "../cache";
import { defineProviderCall } from "../calls";
import { fetchPaaLive } from "../calls/serp";
import { CostAboveMaxError, ProviderError } from "../errors";
import * as providerCacheRepo from "#server/repositories/provider-cache.repo";

import { runDailyMaintenance } from "../maintenance";
import {
  setSpendGuard,
  type SpendGuard,
  type SpendReservation,
} from "../spend-guard";

type Sent = { url: string; body: string | undefined };

const PAA_ESTIMATE = 0.004 + 0; // two live pages, no clicks

function answerBody(options: {
  cost?: number;
  id?: string;
  status?: number;
}): unknown {
  return {
    status_code: 20000,
    cost: options.cost ?? 0.0123,
    tasks: [
      {
        id: options.id ?? "live-1",
        status_code: options.status ?? 20000,
        status_message: options.status === undefined ? "Ok." : "failed",
        cost: options.cost ?? 0.0123,
        result: [{ items: [] }],
      },
    ],
  };
}

let sent: Sent[] = [];
let respond: (index: number) => Promise<unknown> | unknown = () =>
  answerBody({});

const transport: DataForSeoTransport = async (request) => {
  sent.push({ url: request.url, body: request.body });
  const json = await respond(sent.length - 1);
  return { status: 200, json };
};

class RecordingGuard implements SpendGuard {
  readonly events: string[] = [];
  refuse: Error | null = null;
  async reserve(): Promise<SpendReservation> {
    this.events.push("reserve");
    if (this.refuse) throw this.refuse;
    return { id: 7 };
  }
  async settle() {
    this.events.push("settle");
  }
  async release() {
    this.events.push("release");
  }
}

const params = {
  keyword: "hochzeitslocation thüringen",
  locationCode: 2276,
  languageCode: "de",
  clickDepth: 0,
};

async function clearRedis() {
  const redis = getRedis();
  const keys = await redis.keys("provider:*");
  if (keys.length > 0) await redis.del(...keys);
}

async function setup() {
  const owner = await makeUser();
  const project = await makeProject({ userId: owner.id });
  return {
    owner,
    project,
    ctx: {
      actor: owner.id,
      projectCuid: project.cuid,
      feature: "paa_live",
    } as const,
  };
}

const savedEnv = {
  login: process.env.DATAFORSEO_LOGIN,
  password: process.env.DATAFORSEO_PASSWORD,
};

beforeEach(async () => {
  sent = [];
  respond = () => answerBody({});
  process.env.DATAFORSEO_LOGIN = "test-login";
  process.env.DATAFORSEO_PASSWORD = "test-password";
  setDataForSeoTransport(transport);
  await clearRedis();
});

afterEach(() => {
  setDataForSeoTransport(null);
  setSpendGuard(null);
  for (const [name, value] of [
    ["DATAFORSEO_LOGIN", savedEnv.login],
    ["DATAFORSEO_PASSWORD", savedEnv.password],
  ] as const) {
    if (value === undefined) Reflect.deleteProperty(process.env, name);
    else process.env[name] = value;
  }
});

describeIntegration("provider gateway", () => {
  it("an answer that was billed but cannot be read throws with the recorded charge", async () => {
    await withCleanDb(async () => {
      const { ctx } = await setup();
      const unreadable = defineProviderCall<
        { keyword: string },
        { keyword: string },
        never
      >({
        provider: "dataforseo",
        endpoint: "/v3/serp/google/organic/live/advanced",
        repeatable: false,
        normalize: (p) => p,
        buildBody: (request) => [request],
        estimate: () => ({
          expectedUsd: 0.0123,
          maxUsd: 0.0123,
          units: 1,
          assumptions: [],
          pricesAsOf: "2026-12-12",
        }),
        parse: () => {
          throw new Error("unexpected shape");
        },
      });

      const error = await unreadable(ctx, { keyword: "x" }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(ProviderError);
      expect(error).toMatchObject({
        code: "provider_failed",
        possiblyBilled: true,
        billedUsd: 0.0123,
      });
      const entries = await db.select().from(providerCostEntries);
      expect(entries).toHaveLength(1);
      expect(Number(entries[0]!.costUsd)).toBeCloseTo(0.0123, 8);
    });
  });

  it("records a billed call: entry, charge and both rollups carry the reported cost", async () => {
    await withCleanDb(async () => {
      const { project, ctx } = await setup();

      const result = await fetchPaaLive(ctx, params);

      expect(result.cached).toBe(false);
      expect(result.costUsd).toBe(0.0123);
      expect(sent).toHaveLength(1);

      const entries = await db.select().from(providerCostEntries);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        scope: "project",
        feature: "paa_live",
        costUsd: 0.0123,
        cached: false,
        externalTaskId: "live-1",
      });
      const charges = await db.select().from(providerCharges);
      expect(charges).toHaveLength(1);
      expect(charges[0]).toMatchObject({
        projectId: project.id,
        chargedUsd: 0.0123,
      });
      const actual = await db.select().from(providerActualDaily);
      expect(actual).toHaveLength(1);
      expect(actual[0]).toMatchObject({
        scope: "project",
        costUsd: 0.0123,
        calls: 1,
        cachedCalls: 0,
      });
      const charged = await db.select().from(providerCostDaily);
      expect(charged[0]).toMatchObject({
        projectId: project.id,
        chargedUsd: 0.0123,
        calls: 1,
      });
      expect(await db.select().from(providerResponseCache)).toHaveLength(1);
    });
  });

  it("serves the repeat from the cache for 0, and says so in the ledger", async () => {
    await withCleanDb(async () => {
      const { ctx } = await setup();

      const first = await fetchPaaLive(ctx, params);
      const second = await fetchPaaLive(ctx, {
        ...params,
        keyword: "  Hochzeitslocation Thüringen ",
      });

      expect(sent).toHaveLength(1);
      expect(second.cached).toBe(true);
      expect(second.costUsd).toBe(0);
      expect(second.fetchedAt).toEqual(first.fetchedAt);

      const [actual] = await db.select().from(providerActualDaily);
      expect(actual).toMatchObject({
        costUsd: 0.0123,
        calls: 2,
        cachedCalls: 1,
      });
      const entries = await db.select().from(providerCostEntries);
      expect(entries.map((entry) => entry.cached).sort()).toEqual([
        false,
        true,
      ]);
    });
  });

  it("answers from Postgres when Redis lost the copy", async () => {
    await withCleanDb(async () => {
      const { ctx } = await setup();
      await fetchPaaLive(ctx, params);
      await clearRedis();

      const again = await fetchPaaLive(ctx, params);

      expect(again.cached).toBe(true);
      expect(sent).toHaveLength(1);
    });
  });

  it("does not share answers between projects", async () => {
    await withCleanDb(async () => {
      const a = await setup();
      const b = await setup();

      await fetchPaaLive(a.ctx, params);
      const other = await fetchPaaLive(b.ctx, params);

      expect(other.cached).toBe(false);
      expect(sent).toHaveLength(2);
      const charges = await db.select().from(providerCharges);
      expect(charges.map((charge) => charge.projectId).sort()).toEqual(
        [a.project.id, b.project.id].sort(),
      );
    });
  });

  it("makes ten identical parallel requests one call", async () => {
    await withCleanDb(async () => {
      const { ctx } = await setup();
      respond = async () => {
        await new Promise((resolve) => setTimeout(resolve, 120));
        return answerBody({});
      };

      const results = await Promise.all(
        Array.from({ length: 10 }, () => fetchPaaLive(ctx, params)),
      );

      expect(sent).toHaveLength(1);
      expect(results.filter((result) => !result.cached)).toHaveLength(1);
      expect(results.filter((result) => result.cached)).toHaveLength(9);
      const [actual] = await db.select().from(providerActualDaily);
      expect(actual).toMatchObject({
        costUsd: 0.0123,
        calls: 10,
        cachedCalls: 9,
      });
    });
  });

  it("`refresh` skips the cache and replaces the stored answer", async () => {
    await withCleanDb(async () => {
      const { ctx } = await setup();
      await fetchPaaLive(ctx, params);
      respond = () => answerBody({ id: "live-2", cost: 0.02 });

      const refreshed = await fetchPaaLive(ctx, params, { cache: "refresh" });

      expect(refreshed.cached).toBe(false);
      expect(refreshed.costUsd).toBe(0.02);
      expect(sent).toHaveLength(2);
      const rows = await db.select().from(providerResponseCache);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.costUsd).toBe(0.02);
      expect((await fetchPaaLive(ctx, params)).costUsd).toBe(0);
    });
  });

  it("refuses a call whose worst case is above maxCostUsd, before anything is sent", async () => {
    await withCleanDb(async () => {
      const { ctx } = await setup();
      const guard = new RecordingGuard();
      setSpendGuard(guard);

      const error = await fetchPaaLive(ctx, params, {
        maxCostUsd: PAA_ESTIMATE / 2,
      }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(CostAboveMaxError);
      expect((error as CostAboveMaxError).statusCode).toBe(422);
      expect(sent).toHaveLength(0);
      expect(guard.events).toEqual([]);
      expect(await db.select().from(providerCostEntries)).toHaveLength(0);
    });
  });

  it("lets a call through whose worst case equals maxCostUsd", async () => {
    await withCleanDb(async () => {
      const { ctx } = await setup();
      const estimate = await fetchPaaLive.estimate(ctx, params);

      const result = await fetchPaaLive(ctx, params, {
        maxCostUsd: estimate.maxUsd,
      });

      expect(result.cached).toBe(false);
      expect(sent).toHaveLength(1);
    });
  });

  it("estimates 0 for an answer the cache holds", async () => {
    await withCleanDb(async () => {
      const { ctx } = await setup();
      const before = await fetchPaaLive.estimate(ctx, params);
      expect(before.cached).toBe(false);
      expect(before.maxUsd).toBeGreaterThan(0);

      await fetchPaaLive(ctx, params);

      const after = await fetchPaaLive.estimate(ctx, params);
      expect(after).toMatchObject({ cached: true, expectedUsd: 0, maxUsd: 0 });
    });
  });

  it("sends nothing when the provider is not configured", async () => {
    await withCleanDb(async () => {
      const { ctx } = await setup();
      process.env.DATAFORSEO_PASSWORD = "";

      await expect(fetchPaaLive(ctx, params)).rejects.toMatchObject({
        code: "provider_not_configured",
      });
      expect(sent).toHaveLength(0);
      expect(await db.select().from(providerCostEntries)).toHaveLength(0);
    });
  });

  it("answers 404 for a project that is not the caller's, and sends nothing", async () => {
    await withCleanDb(async () => {
      const { project } = await setup();
      const stranger = await makeUser();

      const error = await fetchPaaLive(
        { actor: stranger.id, projectCuid: project.cuid, feature: "paa_live" },
        params,
      ).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ServiceError);
      expect((error as ServiceError).statusCode).toBe(404);
      expect(sent).toHaveLength(0);
    });
  });

  it("records an account-level system call without a charge", async () => {
    await withCleanDb(async () => {
      await setup();
      const result = await fetchPaaLive(
        {
          actor: asSystem("gateway-test"),
          projectCuid: null,
          feature: "paa_live",
        },
        params,
      );

      expect(result.costUsd).toBe(0.0123);
      const [entry] = await db.select().from(providerCostEntries);
      expect(entry).toMatchObject({
        scope: "system",
        actorReason: "gateway-test",
      });
      expect(await db.select().from(providerCharges)).toHaveLength(0);
      const [actual] = await db.select().from(providerActualDaily);
      expect(actual?.scope).toBe("system");
      expect(await db.select().from(providerCostDaily)).toHaveLength(0);
    });
  });

  describe("failures", () => {
    it("gives the reservation back and writes nothing when the request fails", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        const guard = new RecordingGuard();
        setSpendGuard(guard);
        respond = () => answerBody({ status: 40501, cost: 0 });

        const error = await fetchPaaLive(ctx, params).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(ProviderError);
        expect((error as ProviderError).code).toBe("provider_failed");
        expect((error as ProviderError).providerStatusCode).toBe(40501);
        expect(guard.events).toEqual(["reserve", "release"]);
        expect(await db.select().from(providerCostEntries)).toHaveLength(0);
        expect(await db.select().from(providerResponseCache)).toHaveLength(0);
      });
    });

    it("records and charges a failed answer the provider billed, and caches nothing", async () => {
      await withCleanDb(async () => {
        const { project, ctx } = await setup();
        const guard = new RecordingGuard();
        setSpendGuard(guard);
        respond = () =>
          answerBody({ status: 40501, cost: 0.002, id: "bill-1" });

        await expect(fetchPaaLive(ctx, params)).rejects.toMatchObject({
          code: "provider_failed",
        });

        expect(guard.events).toEqual(["reserve", "settle"]);
        const [entry] = await db.select().from(providerCostEntries);
        expect(entry).toMatchObject({
          costUsd: 0.002,
          externalTaskId: "bill-1",
        });
        const [charge] = await db.select().from(providerCharges);
        expect(charge).toMatchObject({
          projectId: project.id,
          chargedUsd: 0.002,
        });
        expect(await db.select().from(providerResponseCache)).toHaveLength(0);
      });
    });

    it("retries a transient provider error that cost nothing, once", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        respond = (index) =>
          index === 0 ? answerBody({ status: 50000, cost: 0 }) : answerBody({});

        const result = await fetchPaaLive(ctx, params);

        expect(result.cached).toBe(false);
        expect(sent).toHaveLength(2);
        expect(await db.select().from(providerCostEntries)).toHaveLength(1);
      });
    });

    it("retries a failure from before the request was sent, once, then gives up", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        setDataForSeoTransport(async (request) => {
          sent.push({ url: request.url, body: request.body });
          throw new Error("connect ECONNREFUSED 127.0.0.1:443");
        });

        await expect(fetchPaaLive(ctx, params)).rejects.toMatchObject({
          code: "provider_failed",
          possiblyBilled: false,
        });
        expect(sent).toHaveLength(2);
        expect(await db.select().from(providerCostEntries)).toHaveLength(0);
      });
    });

    it("does not repeat a request whose connection broke after sending, and counts it", async () => {
      await withCleanDb(async () => {
        const { ctx, project } = await setup();
        const guard = new RecordingGuard();
        setSpendGuard(guard);
        setDataForSeoTransport(async (request) => {
          sent.push({ url: request.url, body: request.body });
          throw new Error("read ECONNRESET");
        });

        await expect(fetchPaaLive(ctx, params)).rejects.toMatchObject({
          code: "provider_failed",
          possiblyBilled: true,
        });

        expect(sent).toHaveLength(1);
        expect(guard.events).toEqual(["reserve", "settle"]);
        const entries = await db.select().from(providerCostEntries);
        expect(entries).toHaveLength(1);
        expect(entries[0]?.endpoint).toMatch(/#unconfirmed$/);
        expect(entries[0]?.costUsd).toBeCloseTo(PAA_ESTIMATE, 6);
        const charges = await db.select().from(providerCharges);
        expect(charges.map((charge) => charge.projectId)).toEqual([project.id]);
        expect(await db.select().from(providerResponseCache)).toHaveLength(0);
      });
    });

    it("keeps a timed-out request as spend and does not let ten waiters call again", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        const guard = new RecordingGuard();
        setSpendGuard(guard);
        setDataForSeoTransport(async (request) => {
          sent.push({ url: request.url, body: request.body });
          await new Promise((resolve) => setTimeout(resolve, 150));
          throw new DataForSeoTransportError("timeout", "slow", null);
        });

        const outcomes = await Promise.allSettled(
          Array.from({ length: 10 }, () => fetchPaaLive(ctx, params)),
        );

        expect(sent).toHaveLength(1);
        expect(outcomes.every((outcome) => outcome.status === "rejected")).toBe(
          true,
        );
        for (const outcome of outcomes) {
          expect((outcome as PromiseRejectedResult).reason).toMatchObject({
            code: "provider_timeout",
          });
        }
        const entries = await db.select().from(providerCostEntries);
        expect(entries).toHaveLength(1);
        expect(entries[0]?.endpoint).toMatch(/#unconfirmed$/);
        expect(guard.events.filter((event) => event === "release")).toEqual([]);
        expect(guard.events.filter((event) => event === "settle")).toHaveLength(
          1,
        );
      });
    });

    it("writes the timeout marker with an expiry, even when the lock ran out first", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        setDataForSeoTransport(async (request) => {
          sent.push({ url: request.url, body: request.body });
          // The call outlived its lock: the key is gone when the timeout lands.
          const redis = getRedis();
          const locks = await redis.keys("provider:lock:*");
          if (locks.length > 0) await redis.del(...locks);
          throw new DataForSeoTransportError("timeout", "slow", null);
        });

        await expect(fetchPaaLive(ctx, params)).rejects.toMatchObject({
          code: "provider_timeout",
        });

        const redis = getRedis();
        const [key] = await redis.keys("provider:lock:*");
        expect(key).toBeDefined();
        // -1 would mean "never expires": KEEPTTL on a missing key.
        const ttl = await redis.ttl(key!);
        expect(ttl).toBeGreaterThan(0);
        expect(ttl).toBeLessThanOrEqual(POSSIBLY_BILLED_TTL_SECONDS);

        // The marker answers an identical request without a second paid call.
        await expect(fetchPaaLive(ctx, params)).rejects.toMatchObject({
          code: "provider_timeout",
        });
        expect(sent).toHaveLength(1);
      });
    });

    it("gives the timeout marker a bounded lifetime when the lock was still held", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        setDataForSeoTransport(async (request) => {
          sent.push({ url: request.url, body: request.body });
          throw new DataForSeoTransportError("timeout", "slow", null);
        });

        await expect(fetchPaaLive(ctx, params)).rejects.toMatchObject({
          code: "provider_timeout",
        });

        const redis = getRedis();
        const [key] = await redis.keys("provider:lock:*");
        const ttl = await redis.ttl(key!);
        expect(ttl).toBeGreaterThan(0);
        expect(ttl).toBeLessThanOrEqual(POSSIBLY_BILLED_TTL_SECONDS);
      });
    });

    it("holds the lock for longer than the whole call can take", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        let lockTtl = 0;
        setDataForSeoTransport(async (request) => {
          sent.push({ url: request.url, body: request.body });
          const redis = getRedis();
          const [key] = await redis.keys("provider:lock:*");
          lockTtl = await redis.ttl(key!);
          return { status: 200, json: answerBody({}) };
        });

        await fetchPaaLive(ctx, params);

        // A repeatable call may spend two full timeouts (2 x 30 s) before it
        // answers; the old fixed lock of 60 s ran out before that.
        expect(lockTtl).toBeGreaterThan(60);
        expect(lockTtl).toBeLessThanOrEqual(
          lockTtlSecondsFor(2 * DATAFORSEO_LIVE_TIMEOUT_MS),
        );
      });
    });

    it("does not retry a transient error that was billed", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        respond = () => answerBody({ status: 50000, cost: 0.002 });

        await expect(fetchPaaLive(ctx, params)).rejects.toMatchObject({
          code: "provider_failed",
        });
        expect(sent).toHaveLength(1);
      });
    });

    it("maps an empty balance to its own code", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        respond = () => answerBody({ status: 40210, cost: 0 });

        await expect(fetchPaaLive(ctx, params)).rejects.toMatchObject({
          code: "provider_out_of_balance",
          statusCode: 503,
        });
      });
    });

    it("sends nothing when the spend guard refuses", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        const guard = new RecordingGuard();
        guard.refuse = new ServiceError(402, "limit reached");
        setSpendGuard(guard);

        await expect(fetchPaaLive(ctx, params)).rejects.toMatchObject({
          statusCode: 402,
        });
        expect(sent).toHaveLength(0);
        expect(await db.select().from(providerCostEntries)).toHaveLength(0);
      });
    });
  });

  describe("a project deleted during the call", () => {
    it("still books the answer: entry, rollups and settlement", async () => {
      await withCleanDb(async () => {
        const { ctx, project } = await setup();
        const guard = new RecordingGuard();
        setSpendGuard(guard);
        respond = async () => {
          await db.delete(projects).where(eq(projects.id, project.id));
          return answerBody({});
        };

        const result = await fetchPaaLive(ctx, params);

        expect(result.costUsd).toBe(0.0123);
        const entries = await db.select().from(providerCostEntries);
        expect(entries).toHaveLength(1);
        expect(result.ledgerEntryId).toBe(entries[0]?.id);
        expect(await db.select().from(providerCharges)).toHaveLength(0);
        const [actual] = await db.select().from(providerActualDaily);
        expect(actual?.costUsd).toBe(0.0123);
        expect(guard.events).toEqual(["reserve", "settle"]);
      });
    });

    it("books a billed failure too", async () => {
      await withCleanDb(async () => {
        const { ctx, project } = await setup();
        const guard = new RecordingGuard();
        setSpendGuard(guard);
        respond = async () => {
          await db.delete(projects).where(eq(projects.id, project.id));
          return answerBody({ status: 50000, cost: 0.002 });
        };

        await expect(fetchPaaLive(ctx, params)).rejects.toMatchObject({
          code: "provider_failed",
        });

        expect(await db.select().from(providerCostEntries)).toHaveLength(1);
        expect(guard.events).toEqual(["reserve", "settle"]);
      });
    });
  });

  describe("the request", () => {
    it("sends a language code with its region in the case the provider knows", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();

        await fetchPaaLive(ctx, { ...params, languageCode: "zh-TW" });

        expect(sent).toHaveLength(1);
        expect(sent[0]?.body).toContain('"language_code":"zh-TW"');
      });
    });
  });

  describe("the cache write", () => {
    it("keeps the ledger entry, the charge and the settlement when the cache row is refused", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        const guard = new RecordingGuard();
        setSpendGuard(guard);
        const upsert = vi
          .spyOn(providerCacheRepo, "upsert")
          .mockRejectedValueOnce(new Error("jsonb refused"));

        const result = await fetchPaaLive(ctx, params);
        upsert.mockRestore();

        expect(result.cached).toBe(false);
        expect(result.costUsd).toBe(0.0123);
        expect(await db.select().from(providerCostEntries)).toHaveLength(1);
        expect(await db.select().from(providerCharges)).toHaveLength(1);
        expect(guard.events).toEqual(["reserve", "settle"]);
        expect(await db.select().from(providerResponseCache)).toHaveLength(0);
        const [actual] = await db.select().from(providerActualDaily);
        expect(actual?.costUsd).toBe(0.0123);
      });
    });

    it("stores an answer that holds NUL and a lone surrogate, without them", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        respond = () => {
          const body = answerBody({}) as {
            tasks: { result: { items: unknown[] }[] }[];
          };
          body.tasks[0]!.result[0]!.items = [
            {
              type: "organic",
              rank_group: 1,
              rank_absolute: 1,
              domain: "a.de",
              url: "https://a.de/",
              title: "a\u0000b\ud800c \ud83d\ude00",
            },
          ];
          return body;
        };

        const first = await fetchPaaLive(ctx, params);

        expect(first.cached).toBe(false);
        expect(await db.select().from(providerCostEntries)).toHaveLength(1);
        const rows = await db.select().from(providerResponseCache);
        expect(rows).toHaveLength(1);
        const stored = JSON.stringify(rows[0]?.payload);
        expect(stored).not.toContain("\\u0000");
        expect(stored).toContain("ab\uFFFDc");
        // A valid pair (an emoji) is untouched.
        expect(stored).toContain("\ud83d\ude00");
        // And it is a real cache row: the repeat is free.
        const second = await fetchPaaLive(ctx, params);
        expect(second.cached).toBe(true);
        expect(sent).toHaveLength(1);
      });
    });
  });

  describe("guard order", () => {
    it("reserves before the request and settles in the same call", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        const guard = new RecordingGuard();
        setSpendGuard(guard);

        await fetchPaaLive(ctx, params);

        expect(guard.events).toEqual(["reserve", "settle"]);
      });
    });

    it("does not touch the guard for a cache hit", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        await fetchPaaLive(ctx, params);
        const guard = new RecordingGuard();
        setSpendGuard(guard);

        await fetchPaaLive(ctx, params);

        expect(guard.events).toEqual([]);
      });
    });
  });

  describe("daily maintenance", () => {
    it("deletes expired cache rows and ledger entries older than 24 months, keeps the rollups", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        await fetchPaaLive(ctx, params);

        const future = new Date(Date.now() + 3 * 365 * 24 * 3600 * 1000);
        const summary = await runDailyMaintenance(future);

        expect(summary).toEqual({
          expiredCacheRows: 1,
          deletedLedgerEntries: 1,
          expiredReservations: 0,
          prunedReservations: 0,
        });
        expect(await db.select().from(providerResponseCache)).toHaveLength(0);
        expect(await db.select().from(providerCostEntries)).toHaveLength(0);
        expect(await db.select().from(providerCharges)).toHaveLength(0);
        const [actual] = await db.select().from(providerActualDaily);
        expect(actual?.costUsd).toBe(0.0123);
      });
    });

    it("leaves a valid cache row and recent entries alone", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        await fetchPaaLive(ctx, params);

        const summary = await runDailyMaintenance(new Date());

        expect(summary).toEqual({
          expiredCacheRows: 0,
          deletedLedgerEntries: 0,
          expiredReservations: 0,
          prunedReservations: 0,
        });
      });
    });

    it("an expired answer is read only when the caller asks for it, and says stale", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        await fetchPaaLive(ctx, params);
        const fresh = await fetchPaaLive.peek(ctx, params);
        const freshAllowed = await fetchPaaLive.peek(ctx, params, {
          allowExpired: true,
        });
        expect(fresh?.stale).toBeFalsy();
        expect(freshAllowed?.stale).toBe(false);

        await ageAnswers();
        const [row] = await db.select().from(providerResponseCache);

        // The normal read, the estimate and the call do not see it.
        expect(await fetchPaaLive.peek(ctx, params)).toBeNull();
        const estimate = await fetchPaaLive.estimate(ctx, params);
        expect(estimate.cached).toBe(false);
        expect(estimate.expectedUsd).toBeGreaterThan(0);
        const stored = await fetchPaaLive.peek(ctx, params, {
          allowExpired: true,
        });
        expect(stored).toMatchObject({
          stale: true,
          fetchedAt: row!.fetchedAt,
        });
        // Reading it does not make it a hot copy again.
        expect(await fetchPaaLive.peek(ctx, params)).toBeNull();
        expect((await fetchPaaLive.estimate(ctx, params)).cached).toBe(false);
        expect(sent).toHaveLength(1);

        const again = await fetchPaaLive(ctx, params);
        expect(again.cached).toBe(false);
        expect(sent).toHaveLength(2);
      });
    });

    it("another project cannot read a stored answer", async () => {
      await withCleanDb(async () => {
        const { ctx, owner } = await setup();
        const other = await makeProject({ userId: owner.id });
        await fetchPaaLive(ctx, params);
        await ageAnswers();

        expect(
          await fetchPaaLive.peek({ ...ctx, projectCuid: other.cuid }, params, {
            allowExpired: true,
          }),
        ).toBeNull();
      });
    });

    it("an expired cache row no longer answers", async () => {
      await withCleanDb(async () => {
        const { ctx } = await setup();
        await fetchPaaLive(ctx, params);
        await db
          .update(providerResponseCache)
          .set({ expiresAt: sql`now() - interval '1 minute'` });
        await clearRedis();

        const again = await fetchPaaLive(ctx, params);

        expect(again.cached).toBe(false);
        expect(sent).toHaveLength(2);
      });
    });
  });

  it("deleting the project keeps the ledger entry as a record without a project", async () => {
    await withCleanDb(async () => {
      const { project, ctx } = await setup();
      await fetchPaaLive(ctx, params);
      await db.execute(sql`delete from projects where id = ${project.id}`);

      expect(await db.select().from(providerCostEntries)).toHaveLength(1);
      const charges = await db
        .select()
        .from(providerCharges)
        .where(eq(providerCharges.entryId, 1));
      expect(charges[0]?.projectId).toBeNull();
      expect(await db.select().from(providerResponseCache)).toHaveLength(0);
    });
  });
});
