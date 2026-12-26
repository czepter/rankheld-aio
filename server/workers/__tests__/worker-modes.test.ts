import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BROWSER_WORKER_QUEUES,
  isQueueEnabledForProfile,
  resolveWorkerProfile,
  startWorkers,
  stopWorkers,
} from "../index";

const createdWorkers = vi.hoisted(() => [] as string[]);
const scheduledCrons = vi.hoisted(() => [] as string[]);

vi.mock("#server/db", () => ({
  db: {},
  schema: {},
  dialect: "postgres",
  runInTransaction: vi.fn(),
}));

vi.mock("#server/infra/redis", () => ({
  getRedis: vi.fn(),
  getBullConnection: vi.fn(),
}));

vi.mock("#server/infra/env", () => ({
  assertServerEnv: vi.fn(),
  getEnv: vi.fn(() => ({})),
}));

vi.mock("#server/infra/sentry", () => ({
  initErrorTracking: vi.fn(async () => false),
  flushErrorTracking: vi.fn(async () => undefined),
  captureError: vi.fn(),
}));

vi.mock("#server/services/health/worker-heartbeat", () => ({
  startWorkerHeartbeat: vi.fn(async () => undefined),
  stopWorkerHeartbeat: vi.fn(async () => undefined),
}));

vi.mock("../queues", () => ({
  createWorker: vi.fn((queueName: string) => {
    createdWorkers.push(queueName);
    return {
      name: queueName,
      close: vi.fn(async () => undefined),
    };
  }),
  queues: {},
}));

vi.mock("../lib/cron-scheduler", () => {
  const names = [
    "scheduleDailyPageDiscovery",
    "scheduleGscFreshnessProbe",
    "scheduleWeeklyRenderingDetection",
    "scheduleMonthlyCloudCwv",
    "scheduleMonthlyT2Derivation",
    "scheduleDailyOnpageRollup",
    "scheduleDailyRankingAlerts",
    "scheduleDailyRecommendations",
    "scheduleWeeklyRankingSummary",
    "scheduleDailySerpTracking",
    "scheduleDailySearchVolume",
    "scheduleMonthlyDataForSeoLocationsSync",
    "scheduleSerpReconcile",
    "scheduleSerpCatchUp",
    "scheduleDailySiteAuditTick",
    "scheduleGscSiteHealth",
    "scheduleDailyMaintenance",
    "scheduleGaIncremental",
    "scheduleBingSync",
    "scheduleDailySearchOpportunities",
    "scheduleDailyBacklinkArchive",
    "scheduleDailyDomainWatch",
    "scheduleAccountDeletionSweep",
    "scheduleWeeklyAiVisibility",
    "scheduleAiVisibilitySweep",
  ] as const;

  return Object.fromEntries(
    names.map((name) => [
      name,
      vi.fn(async () => {
        scheduledCrons.push(name);
        return { stop: vi.fn() };
      }),
    ]),
  );
});

const EXPECTED_BROWSER_QUEUES = [
  "cwv-on-discovery",
  "cwv-scheduled",
  "audit-lighthouse",
  "rendering-detect",
  "page-comparison",
];

function extractRegisteredQueueNamesFromSource(): string[] {
  const source = readFileSync(
    resolve(import.meta.dirname, "../index.ts"),
    "utf8",
  );
  const names: string[] = [];
  const regex = /\bregister\(\s*"([^"]+)"/g;
  for (const match of source.matchAll(regex)) {
    names.push(match[1]!);
  }
  return names;
}

describe("worker queue profile helpers", () => {
  it("defaults to 'all' when WORKER_PROFILE is unset or blank", () => {
    expect(resolveWorkerProfile(undefined)).toBe("all");
    expect(resolveWorkerProfile("")).toBe("all");
    expect(resolveWorkerProfile("   ")).toBe("all");
  });

  it("resolves valid WORKER_PROFILE values", () => {
    expect(resolveWorkerProfile("all")).toBe("all");
    expect(resolveWorkerProfile("core")).toBe("core");
    expect(resolveWorkerProfile("browser")).toBe("browser");
    expect(resolveWorkerProfile(" core ")).toBe("core");
    expect(resolveWorkerProfile(" browser ")).toBe("browser");
  });

  it("throws a clear error on invalid WORKER_PROFILE values", () => {
    expect(() => resolveWorkerProfile("invalid")).toThrow(/WORKER_PROFILE/);
    expect(() => resolveWorkerProfile("ALL")).toThrow(/all.*core.*browser/);
    expect(() => resolveWorkerProfile("web")).toThrow(/Invalid WORKER_PROFILE/);
  });

  it("defines the exact set of browser queues", () => {
    expect([...BROWSER_WORKER_QUEUES].sort()).toEqual(
      [...EXPECTED_BROWSER_QUEUES].sort(),
    );
  });

  it("partitions every registered queue cleanly across 'all', 'core', and 'browser'", () => {
    const allQueues = extractRegisteredQueueNamesFromSource();
    expect(allQueues.length).toBeGreaterThan(EXPECTED_BROWSER_QUEUES.length);

    for (const browserQueue of EXPECTED_BROWSER_QUEUES) {
      expect(allQueues).toContain(browserQueue);
    }

    for (const queueName of allQueues) {
      expect(isQueueEnabledForProfile(queueName, "all")).toBe(true);

      const inBrowser = isQueueEnabledForProfile(queueName, "browser");
      const inCore = isQueueEnabledForProfile(queueName, "core");

      expect(inBrowser).toBe(BROWSER_WORKER_QUEUES.has(queueName));
      expect(inCore).toBe(!BROWSER_WORKER_QUEUES.has(queueName));
      expect(inBrowser !== inCore).toBe(true);
    }
  });
});

describe("startWorkers profile registration", () => {
  const originalProfile = process.env.WORKER_PROFILE;
  const allRegisteredQueues = extractRegisteredQueueNamesFromSource();

  beforeEach(() => {
    createdWorkers.length = 0;
    scheduledCrons.length = 0;
    delete process.env.WORKER_PROFILE;
  });

  afterEach(async () => {
    await stopWorkers();
    if (originalProfile === undefined) {
      delete process.env.WORKER_PROFILE;
    } else {
      process.env.WORKER_PROFILE = originalProfile;
    }
  });

  it("registers all queues and all cron schedules in default 'all' mode", async () => {
    await startWorkers();

    expect(createdWorkers).toEqual(allRegisteredQueues);
    expect(scheduledCrons).toHaveLength(25);
  });

  it("registers only non-browser queues and all cron schedules in 'core' mode", async () => {
    process.env.WORKER_PROFILE = "core";
    await startWorkers();

    const expectedCoreQueues = allRegisteredQueues.filter(
      (name) => !BROWSER_WORKER_QUEUES.has(name),
    );
    expect(createdWorkers).toEqual(expectedCoreQueues);
    for (const browserQueue of EXPECTED_BROWSER_QUEUES) {
      expect(createdWorkers).not.toContain(browserQueue);
    }
    expect(scheduledCrons).toHaveLength(25);
  });

  it("registers only browser queues and skips cron registration in 'browser' mode", async () => {
    process.env.WORKER_PROFILE = "browser";
    await startWorkers();

    expect([...createdWorkers].sort()).toEqual(
      [...EXPECTED_BROWSER_QUEUES].sort(),
    );
    expect(scheduledCrons).toHaveLength(0);
  });

  it("rejects invalid WORKER_PROFILE before registering any workers or crons", async () => {
    process.env.WORKER_PROFILE = "bogus";
    await expect(startWorkers()).rejects.toThrow(/Invalid WORKER_PROFILE/);
    expect(createdWorkers).toHaveLength(0);
    expect(scheduledCrons).toHaveLength(0);
  });
});
