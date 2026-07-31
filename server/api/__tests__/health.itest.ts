// Exercises the health endpoints against the real test database and the real
// local Redis, in both directions: healthy, and degraded with a dependency
// unreachable. A health endpoint that has only ever been observed returning
// 200 has not been tested.
//
// The database probe is only mocked for the degraded case (there is no safe
// way to take the shared Postgres away mid-run); the healthy case runs the
// genuine `select 1` and the genuine migration-ledger read.

import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  callEndpointWithResponse,
  installNitroGlobals,
} from "#server/test/endpoint";
import { describeIntegration } from "#server/test/harness";

installNitroGlobals();

const mocks = vi.hoisted(() => ({
  ping: vi.fn(),
  getSession: vi.fn(),
}));

vi.mock("#server/repositories/health.repo", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("#server/repositories/health.repo")>();
  return { ...actual, ping: mocks.ping };
});

vi.mock("#server/utils/auth", () => ({
  auth: { api: { getSession: mocks.getSession } },
}));

type HealthBody = {
  status: string;
  database?: { ok: boolean; error?: string };
  redis?: { ok: boolean };
  migrations?: { applied: number | null; latestHash: string | null };
  workers?: { live: number; ok: boolean };
};

describeIntegration("GET /api/health", () => {
  let handler: typeof import("#server/api/health.get").default;
  let realPing: () => Promise<void>;
  let resetCache: () => void;
  let heartbeat: typeof import("#server/services/health/worker-heartbeat");
  let redis: import("ioredis").Redis;

  beforeAll(async () => {
    handler = (await import("#server/api/health.get")).default;
    ({ __resetHealthCacheForTests: resetCache } = await import(
      "#server/services/health/check"
    ));
    heartbeat = await import("#server/services/health/worker-heartbeat");
    ({ ping: realPing } = await vi.importActual<
      typeof import("#server/repositories/health.repo")
    >("#server/repositories/health.repo"));
    redis = (await import("#server/infra/redis")).getRedis();
  });

  beforeEach(async () => {
    // The service caches for five seconds and the tests below flip dependency
    // state between assertions, so every case starts from a cold snapshot.
    resetCache();
    mocks.ping.mockReset();
    mocks.ping.mockImplementation(() => realPing());
    mocks.getSession.mockReset();
    mocks.getSession.mockResolvedValue(null);
    await redis.del(heartbeat.WORKER_HEARTBEAT_KEY);
  });

  it("reports healthy with a terse anonymous payload and no caching", async () => {
    const { body, statusCode, headers } =
      await callEndpointWithResponse<HealthBody>(handler);

    expect(statusCode).toBe(200);
    expect(body).toEqual({ status: "ok" });
    expect(headers["cache-control"]).toBe("no-store");
  });

  it("withholds every internal detail from an anonymous caller", async () => {
    const { body } = await callEndpointWithResponse<HealthBody>(handler);

    // Explicit rather than implied by toEqual above: this is the disclosure
    // contract of an internet-reachable, unauthenticated endpoint.
    expect(Object.keys(body)).toEqual(["status"]);
    for (const leak of [
      "database",
      "redis",
      "migrations",
      "workers",
      "checkedAt",
    ]) {
      expect(body).not.toHaveProperty(leak);
    }
    expect(JSON.stringify(body)).not.toMatch(/postgres|redis:\/\/|localhost/i);
  });

  it("answers 503 with no detail when the database is unreachable", async () => {
    mocks.ping.mockRejectedValue(
      new Error(
        'connect ECONNREFUSED 127.0.0.1:5432 for user "adonisjs" on database "rankheld_aio_test"',
      ),
    );

    const { body, statusCode } =
      await callEndpointWithResponse<HealthBody>(handler);

    expect(statusCode).toBe(503);
    expect(body).toEqual({ status: "error" });
    // The driver error text names a host, a port, a user and a database.
    // None of it may reach an anonymous caller.
    expect(JSON.stringify(body)).not.toContain("ECONNREFUSED");
    expect(JSON.stringify(body)).not.toContain("adonisjs");
  });

  it("gives an authenticated admin the full snapshot, including the applied migration count", async () => {
    mocks.getSession.mockResolvedValue({
      session: { id: "sess-health" },
      user: { id: "admin-health", role: "admin" },
    });

    const { body, statusCode } = await callEndpointWithResponse<HealthBody>(
      handler,
      { headers: { cookie: "better-auth.session_token=stub" } },
    );

    expect(statusCode).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.database?.ok).toBe(true);
    expect(body.redis?.ok).toBe(true);
    // The test database is migrated by server/test/migrate-test.ts, so the
    // ledger is non-empty and the hash is a sha256 hex digest.
    expect(body.migrations?.applied).toBeGreaterThan(0);
    expect(body.migrations?.latestHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("surfaces the failure reason to an admin while still answering 503", async () => {
    mocks.ping.mockRejectedValue(new Error("ECONNREFUSED probe-marker"));
    mocks.getSession.mockResolvedValue({
      session: { id: "sess-health" },
      user: { id: "admin-health", role: "admin" },
    });

    const { body, statusCode } = await callEndpointWithResponse<HealthBody>(
      handler,
      { headers: { cookie: "better-auth.session_token=stub" } },
    );

    expect(statusCode).toBe(503);
    expect(body.database?.ok).toBe(false);
    expect(body.database?.error).toContain("probe-marker");
  });

  it("stays healthy when no worker is running — the app is not the worker", async () => {
    mocks.getSession.mockResolvedValue({
      session: { id: "sess-health" },
      user: { id: "admin-health", role: "admin" },
    });

    const { body, statusCode } = await callEndpointWithResponse<HealthBody>(
      handler,
      { headers: { cookie: "better-auth.session_token=stub" } },
    );

    expect(statusCode).toBe(200);
    expect(body.workers?.live).toBe(0);
    expect(body.workers?.ok).toBe(false);
  });
});

describeIntegration("GET /api/health/worker", () => {
  let workerHandler: typeof import("#server/api/health/worker.get").default;
  let heartbeat: typeof import("#server/services/health/worker-heartbeat");
  let resetCache: () => void;
  let redis: import("ioredis").Redis;

  beforeAll(async () => {
    workerHandler = (await import("#server/api/health/worker.get")).default;
    heartbeat = await import("#server/services/health/worker-heartbeat");
    ({ __resetHealthCacheForTests: resetCache } = await import(
      "#server/services/health/check"
    ));
    redis = (await import("#server/infra/redis")).getRedis();
  });

  beforeEach(async () => {
    resetCache();
    mocks.ping.mockReset();
    mocks.ping.mockResolvedValue(undefined);
    await redis.del(heartbeat.WORKER_HEARTBEAT_KEY);
  });

  it("answers 503 when no worker has beaten recently", async () => {
    // A heartbeat older than the staleness window is exactly the crashed-worker
    // case: the mark is still in Redis because nothing cleared it.
    await heartbeat.writeWorkerHeartbeat(
      "stale-instance",
      Date.now() - heartbeat.WORKER_HEARTBEAT_STALE_MS - 1_000,
    );
    resetCache();

    const { body, statusCode } =
      await callEndpointWithResponse<HealthBody>(workerHandler);

    expect(statusCode).toBe(503);
    expect(body).toEqual({ status: "error" });
  });

  it("answers 200 once a worker beats, and 503 again after it shuts down", async () => {
    await heartbeat.writeWorkerHeartbeat("live-instance");
    resetCache();

    const live = await callEndpointWithResponse<HealthBody>(workerHandler);
    expect(live.statusCode).toBe(200);
    expect(live.body).toEqual({ status: "ok" });

    await heartbeat.clearWorkerHeartbeat("live-instance");
    resetCache();

    const gone = await callEndpointWithResponse<HealthBody>(workerHandler);
    expect(gone.statusCode).toBe(503);
    expect(gone.body).toEqual({ status: "error" });
  });
});
