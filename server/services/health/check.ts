import { getRedis } from "#server/infra/redis";
import * as healthRepo from "#server/repositories/health.repo";

import { readWorkerLiveness, type WorkerLiveness } from "./worker-heartbeat";

/**
 * The dependency probe behind GET /api/health.
 *
 * Three properties this file exists to guarantee, in order of how badly each
 * one bites when it is missing:
 *
 * 1. **It always answers.** Every probe is time-boxed. ioredis is configured
 *    with `maxRetriesPerRequest: null` (see server/infra/redis.ts), which
 *    means a command issued while Redis is down waits for the reconnect
 *    *forever* rather than rejecting. Without a timeout the health endpoint
 *    would hang exactly when it has something to report, Docker would record
 *    a probe timeout, and the reason would be invisible. A hung dependency
 *    must surface as `ok: false`, not as a hung request.
 *
 * 2. **It is cheap.** A `select 1`, a `PING`, one small ledger read and one
 *    ZRANGE, all in parallel, behind a short cache. Docker polls this for the
 *    lifetime of the deployment and the endpoint is unauthenticated, so an
 *    anonymous caller must not be able to convert requests into database
 *    load. The cache is what makes a request flood cost one round trip per
 *    CACHE_TTL_MS instead of one per request.
 *
 * 3. **It never leaks.** This module collects error text because an admin
 *    needs it; the adapter decides who sees it. See server/api/health.get.ts.
 */

/** Longer than a healthy round trip by orders of magnitude, shorter than the
 *  5s `timeout:` in the compose healthchecks — so a wedged dependency is
 *  reported as unhealthy by us rather than timed out by Docker. */
const PROBE_TIMEOUT_MS = 2_000;

/**
 * Successive probes inside this window reuse one result. Chosen against the
 * 15s healthcheck interval: it never makes a real healthcheck stale (each
 * poll still does real work), but it caps what a flood of anonymous requests
 * can cost at one probe per 5 seconds.
 */
const CACHE_TTL_MS = 5_000;

export type ProbeResult = {
  ok: boolean;
  latencyMs: number;
  /** Never returned to an anonymous caller. */
  error?: string;
};

export type HealthSnapshot = {
  status: "ok" | "error";
  checkedAt: string;
  database: ProbeResult;
  redis: ProbeResult;
  migrations: {
    applied: number | null;
    latestHash: string | null;
    appliedAt: string | null;
  };
  workers: WorkerLiveness & { ok: boolean; lastHeartbeatAt: string | null };
};

class ProbeTimeoutError extends Error {
  constructor(label: string) {
    super(`${label} probe timed out after ${PROBE_TIMEOUT_MS}ms`);
    this.name = "ProbeTimeoutError";
  }
}

/**
 * Note the loser of the race is abandoned, not cancelled — neither postgres-js
 * nor ioredis takes an AbortSignal here. That is acceptable for a `select 1`
 * and a `PING`: the abandoned command completes or dies with its connection,
 * and at one probe per CACHE_TTL_MS at most they cannot pile up.
 */
async function withTimeout<T>(label: string, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new ProbeTimeoutError(label)),
          PROBE_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function probe(
  label: string,
  work: () => Promise<void>,
): Promise<ProbeResult> {
  const started = Date.now();
  try {
    await withTimeout(label, work());
    return { ok: true, latencyMs: Date.now() - started };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: describe(error),
    };
  }
}

function toIso(epochMs: number | null): string | null {
  return epochMs === null ? null : new Date(epochMs).toISOString();
}

async function readMigrations(): Promise<HealthSnapshot["migrations"]> {
  try {
    const state = await withTimeout(
      "migrations",
      healthRepo.readMigrationState(),
    );
    return {
      applied: state.applied,
      latestHash: state.latestHash,
      appliedAt: toIso(state.latestAppliedAtMs),
    };
  } catch {
    // Deliberately not fatal on its own. A reachable database with an
    // unreadable ledger (fresh volume, migrations not yet run) is a real and
    // distinct state; the database probe above is what decides reachability.
    return { applied: null, latestHash: null, appliedAt: null };
  }
}

async function readWorkers(): Promise<HealthSnapshot["workers"]> {
  try {
    const liveness = await withTimeout("workers", readWorkerLiveness());
    return {
      ...liveness,
      ok: liveness.live > 0,
      lastHeartbeatAt: toIso(liveness.lastHeartbeatAtMs),
    };
  } catch {
    return {
      live: 0,
      lastHeartbeatAtMs: null,
      lastHeartbeatAt: null,
      staleAfterMs: 0,
      ok: false,
    };
  }
}

async function runChecks(): Promise<HealthSnapshot> {
  const [database, redis, migrations, workers] = await Promise.all([
    probe("database", () => healthRepo.ping()),
    probe("redis", async () => {
      await getRedis().ping();
    }),
    readMigrations(),
    readWorkers(),
  ]);

  return {
    // Worker liveness is reported but does NOT decide this status. The app
    // container is what answers this endpoint, and an app that can serve
    // requests against a reachable database and Redis is healthy even when
    // the worker container is down — marking it unhealthy would restart the
    // wrong container and, via `depends_on: service_healthy`, could deadlock
    // the two against each other. Worker liveness has its own endpoint and
    // its own container healthcheck.
    status: database.ok && redis.ok ? "ok" : "error",
    checkedAt: new Date().toISOString(),
    database,
    redis,
    migrations,
    workers,
  };
}

let cachedAt = 0;
let cached: HealthSnapshot | null = null;
let inFlight: Promise<HealthSnapshot> | null = null;

/**
 * Cached, single-flight dependency snapshot. Concurrent callers share one
 * probe: without that, a burst of N simultaneous requests issues N `select 1`s
 * before the first result is cached, which is precisely the amplification the
 * cache is meant to prevent.
 */
export async function getHealthSnapshot(): Promise<HealthSnapshot> {
  const now = Date.now();
  if (cached && now - cachedAt < CACHE_TTL_MS) return cached;
  if (inFlight) return inFlight;

  inFlight = runChecks()
    .then((snapshot) => {
      cached = snapshot;
      cachedAt = Date.now();
      return snapshot;
    })
    .finally(() => {
      inFlight = null;
    });

  return inFlight;
}

/** Test seam: drop the cached snapshot so a test can vary dependency state. */
export function __resetHealthCacheForTests(): void {
  cached = null;
  cachedAt = 0;
  inFlight = null;
}
