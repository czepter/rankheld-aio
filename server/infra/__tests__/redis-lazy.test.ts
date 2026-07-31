import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The regression this file exists for: nine modules constructed
 * `new Redis(...)` at module scope, so `import`ing any of them opened a TCP
 * connection. Unit tests that only wanted a pure helper started dialling
 * Redis, and CI stayed red until a Redis service was added to the workflow to
 * satisfy connections that no test ever intended to make.
 *
 * The assertion is deliberately about the *constructor*, not about socket
 * behaviour. ioredis connects eagerly on construction (that is the whole
 * problem), so "the ioredis constructor was never called during import" is
 * exactly equivalent to "importing this module opened no connection", and it
 * is observable without a live server.
 */
const redisConstructor = vi.fn(function RedisMock(this: Record<string, never>) {
  return {
    // BullMQ reads .options and .status off whatever client it is handed.
    options: {},
    status: "ready",
    on: vi.fn(),
    off: vi.fn(),
    once: vi.fn(),
    setMaxListeners: vi.fn(),
    connect: vi.fn(async () => undefined),
    disconnect: vi.fn(),
    duplicate: vi.fn(),
  };
});

vi.mock("ioredis", () => ({
  Redis: redisConstructor,
  default: redisConstructor,
}));

/**
 * The modules that used to connect at import time. Kept as an explicit list
 * rather than a glob so that a new offender has to be added here consciously.
 */
const previouslyEagerModules = [
  "#server/utils/metrics",
  "#server/workers/queues",
  "#server/services/events/project-events",
  "#server/services/observability/worker-task-audit",
  "#server/api/projects/[cuid]/events.get",
  "#server/api/admin/worker-task-events/stream.get",
  "#server/workers/processors/gsc-backfill",
  "#server/workers/processors/cache-warm",
  "#server/workers/processors/gsc-incremental",
  // Already lazy before this change, migrated onto the shared singletons with
  // the rest so REDIS_URL has exactly one reader.
  "#server/utils/rate-limiter",
  "#server/workers/processors/gsc-freshness-probe",
  "#server/workers/lib/gsc-auth-expired-notification",
];

describe("redis connections are lazy", () => {
  beforeEach(async () => {
    redisConstructor.mockClear();
    const { __resetRedisForTests } = await import("#server/infra/redis");
    __resetRedisForTests();
  });

  it.each(previouslyEagerModules)(
    "importing %s connects nothing",
    async (specifier) => {
      await import(/* @vite-ignore */ specifier);

      expect(redisConstructor).not.toHaveBeenCalled();
    },
  );

  it("constructs the general-purpose client on first use and reuses it", async () => {
    const { getRedis } = await import("#server/infra/redis");

    expect(redisConstructor).not.toHaveBeenCalled();

    const first = getRedis();
    const second = getRedis();

    expect(redisConstructor).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
  });

  it("gives BullMQ a connection of its own", async () => {
    const { getRedis, getBullConnection } = await import("#server/infra/redis");

    const general = getRedis();
    const bull = getBullConnection();

    expect(redisConstructor).toHaveBeenCalledTimes(2);
    expect(bull).not.toBe(general);
    // Both must carry maxRetriesPerRequest: null — BullMQ throws on an
    // instance without it, and the general client would otherwise reject
    // in-flight commands during a Redis restart.
    for (const call of redisConstructor.mock.calls) {
      expect(call[1]).toMatchObject({ maxRetriesPerRequest: null });
    }
    expect(getBullConnection()).toBe(bull);
  });
});
