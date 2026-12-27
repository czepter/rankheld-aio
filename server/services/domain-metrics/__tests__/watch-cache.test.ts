/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProviderCacheRow } from "#server/repositories/provider-cache.repo";
import type { ProjectRow } from "#server/repositories/project.repo";
import { asSystem } from "#server/services/context";
import { PROVIDER_FEATURES } from "~~/shared/utils/provider-features";

const SUMMARY_COST_USD = 0.024036;
const OVERVIEW_COST_USD = 0.01212;
const LINKS_COST_USD = 0.02472;
const SINGLE_WATCH_RUN_USD =
  OVERVIEW_COST_USD + SUMMARY_COST_USD + 2 * LINKS_COST_USD;

type FakeRedisEntry = { value: string; expiresAtMs: number };

const state = vi.hoisted(() => {
  const redisStore = new Map<string, FakeRedisEntry>();
  const cacheRows = new Map<string, ProviderCacheRow>();
  const sentCalls: Array<{ endpoint: string; body: unknown }> = [];
  const ledgerEntries: Array<{
    feature: string;
    endpoint: string;
    costUsd: number;
    cached: boolean;
  }> = [];
  let nextLedgerId = 1;
  let nextCacheId = 1;
  let summaryBacklinksCount = 1200;
  let watchInterval: "off" | "weekly" | "monthly" = "weekly";
  let lastWatchDay: string | null = null;
  const archiveClaims = new Set<string>();
  let nextMetricId = 1;

  const project: ProjectRow = {
    id: 42,
    cuid: "proj_cache_test",
    userId: "owner_1",
    teamId: null,
    name: "Example",
    rootUrl: "https://example.com",
    backlinkArchiveInterval: "daily",
    backlinkArchiveVersion: 1,
  } as unknown as ProjectRow;

  return {
    redisStore,
    cacheRows,
    sentCalls,
    ledgerEntries,
    project,
    get summaryBacklinksCount() {
      return summaryBacklinksCount;
    },
    set summaryBacklinksCount(v: number) {
      summaryBacklinksCount = v;
    },
    get watchInterval() {
      return watchInterval;
    },
    set watchInterval(v: "off" | "weekly" | "monthly") {
      watchInterval = v;
    },
    get lastWatchDay() {
      return lastWatchDay;
    },
    set lastWatchDay(v: string | null) {
      lastWatchDay = v;
    },
    archiveClaims,
    nextLedgerId: () => nextLedgerId++,
    nextCacheId: () => nextCacheId++,
    nextMetricId: () => nextMetricId++,
    reset() {
      redisStore.clear();
      cacheRows.clear();
      sentCalls.length = 0;
      ledgerEntries.length = 0;
      nextLedgerId = 1;
      nextCacheId = 1;
      summaryBacklinksCount = 1200;
      watchInterval = "weekly";
      lastWatchDay = null;
      archiveClaims.clear();
      nextMetricId = 1;
    },
  };
});

function cacheMapKey(projectId: number | null, cacheKey: string): string {
  return `${projectId ?? "system"}:${cacheKey}`;
}

vi.mock("#server/infra/redis", () => ({
  getRedis: () => ({
    async get(key: string) {
      const entry = state.redisStore.get(key);
      if (!entry) return null;
      if (Date.now() >= entry.expiresAtMs) {
        state.redisStore.delete(key);
        return null;
      }
      return entry.value;
    },
    async exists(key: string) {
      const entry = state.redisStore.get(key);
      if (!entry) return 0;
      if (Date.now() >= entry.expiresAtMs) {
        state.redisStore.delete(key);
        return 0;
      }
      return 1;
    },
    async set(
      key: string,
      value: string,
      _ex: string,
      ttlSeconds: number,
      nx?: string,
    ) {
      const existing = state.redisStore.get(key);
      const alive = existing && Date.now() < existing.expiresAtMs;
      if (nx === "NX" && alive) return null;
      state.redisStore.set(key, {
        value,
        expiresAtMs: Date.now() + ttlSeconds * 1000,
      });
      return "OK";
    },
    async eval(_script: string, _numKeys: number, key: string, token: string) {
      const entry = state.redisStore.get(key);
      if (entry?.value === token) {
        state.redisStore.delete(key);
        return 1;
      }
      return 0;
    },
  }),
}));

vi.mock("#server/repositories/provider-cache.repo", () => ({
  findValid: vi.fn(
    async (projectId: number | null, cacheKey: string, now: Date) => {
      const row = state.cacheRows.get(cacheMapKey(projectId, cacheKey));
      if (!row) return null;
      return row.expiresAt.getTime() > now.getTime() ? row : null;
    },
  ),
  findStored: vi.fn(async (projectId: number | null, cacheKey: string) => {
    return state.cacheRows.get(cacheMapKey(projectId, cacheKey)) ?? null;
  }),
  upsert: vi.fn(async (row: Omit<ProviderCacheRow, "id">) => {
    const key = cacheMapKey(row.projectId ?? null, row.cacheKey);
    const existing = state.cacheRows.get(key);
    state.cacheRows.set(key, {
      id: existing?.id ?? state.nextCacheId(),
      projectId: row.projectId ?? null,
      cacheKey: row.cacheKey,
      provider: row.provider,
      endpoint: row.endpoint,
      feature: row.feature,
      params: row.params,
      payload: row.payload,
      costUsd: row.costUsd,
      ledgerEntryId: row.ledgerEntryId ?? null,
      fetchedAt: row.fetchedAt,
      expiresAt: row.expiresAt,
    });
  }),
}));

vi.mock("#server/repositories/transaction.repo", () => ({
  inTransaction: async <T>(fn: () => Promise<T>) => fn(),
}));

vi.mock("#server/services/spend/guard", () => ({}));

vi.mock("#server/services/spend/limits", () => ({
  spendPeriods: (now: Date) => ({
    dayStart: now.toISOString().slice(0, 10),
    monthStart: `${now.toISOString().slice(0, 7)}-01`,
  }),
}));

vi.mock("#server/services/provider/ledger", () => ({
  writeLedgerEntry: vi.fn(
    async (entry: {
      feature: string;
      endpoint: string;
      costUsd: number;
      cached: boolean;
    }) => {
      const entryId = state.nextLedgerId();
      state.ledgerEntries.push({
        feature: entry.feature,
        endpoint: entry.endpoint,
        costUsd: entry.costUsd,
        cached: entry.cached,
      });
      return { recorded: true, entryId };
    },
  ),
}));

vi.mock("#server/services/provider/task-recording", () => ({
  writeTaskResiliently: vi.fn(
    async (
      entry: { feature: string; endpoint: string; costUsd: number },
      settle: (done: {
        entryId: number;
        chargedUsd: number;
        actualUsd: number;
      }) => Promise<void>,
    ) => {
      const entryId = state.nextLedgerId();
      state.ledgerEntries.push({
        feature: entry.feature,
        endpoint: entry.endpoint,
        costUsd: entry.costUsd,
        cached: false,
      });
      await settle({
        entryId,
        chargedUsd: entry.costUsd,
        actualUsd: entry.costUsd,
      });
      return { status: "recorded" as const, entryId };
    },
  ),
  recordUnconfirmedSpend: vi.fn(async () => ({ complete: true })),
}));

vi.mock("#server/infra/provider/dataforseo-http", () => ({
  DATAFORSEO_LIVE_TIMEOUT_MS: 30_000,
  DATAFORSEO_TASK_POST_TIMEOUT_MS: 30_000,
  DataForSeoTransportError: class extends Error {},
  isDataForSeoConfigured: () => true,
  dataForSeoRequest: vi.fn(
    async (_method: string, endpoint: string, body: unknown) => {
      state.sentCalls.push({ endpoint, body });
      if (endpoint === "/v3/backlinks/summary/live") {
        return {
          status_code: 20000,
          cost: SUMMARY_COST_USD,
          tasks: [
            {
              id: `summary-${state.sentCalls.length}`,
              status_code: 20000,
              status_message: "Ok.",
              cost: SUMMARY_COST_USD,
              result: [
                {
                  target: "example.com",
                  rank: 42,
                  backlinks: state.summaryBacklinksCount,
                  referring_domains: 80,
                  referring_pages: 200,
                  backlinks_spam_score: 5,
                  info: { target_spam_score: 2 },
                  broken_backlinks: 0,
                  broken_pages: 0,
                },
              ],
            },
          ],
        };
      }
      if (endpoint === "/v3/dataforseo_labs/google/domain_rank_overview/live") {
        return {
          status_code: 20000,
          cost: OVERVIEW_COST_USD,
          tasks: [
            {
              id: `overview-${state.sentCalls.length}`,
              status_code: 20000,
              status_message: "Ok.",
              cost: OVERVIEW_COST_USD,
              result: [
                {
                  items: [
                    {
                      metrics: {
                        organic: {
                          etv: 1500,
                          count: 320,
                        },
                      },
                    },
                  ],
                },
              ],
            },
          ],
        };
      }
      if (endpoint === "/v3/backlinks/backlinks/live") {
        return {
          status_code: 20000,
          cost: LINKS_COST_USD,
          tasks: [
            {
              id: `links-${state.sentCalls.length}`,
              status_code: 20000,
              status_message: "Ok.",
              cost: LINKS_COST_USD,
              result: [{ total_count: 0, items_count: 0, items: [] }],
            },
          ],
        };
      }
      throw new Error(`Unexpected endpoint: ${endpoint}`);
    },
  ),
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: vi.fn(async () => state.project),
}));

vi.mock("#server/services/research/market", () => ({
  resolveMarket: vi.fn(async () => ({
    nationalLocationCode: 2276,
    languageCode: "de",
  })),
}));

vi.mock("#server/services/spend/amounts-visible", () => ({
  amountsVisibleTo: vi.fn(async () => true),
}));

vi.mock("#server/services/backlinks/gate", () => ({
  isBacklinksEnabled: vi.fn(async () => true),
  translateBacklinkFailure: (err: unknown) => err,
  billedUsdOf: () => 0,
  failureCode: () => "unknown",
}));

vi.mock("#server/services/backlinks/snapshots", () => ({
  writeSummarySnapshot: vi.fn(async () => null),
}));

vi.mock("#server/repositories/backlink-archive-run.repo", () => ({
  lastAttemptDays: vi.fn(async () => new Map<number, string>()),
  listBlockedProjectIds: vi.fn(async () => new Set<number>()),
  claim: vi.fn(async (projectId: number, day: string) => {
    const key = `${projectId}:${day}`;
    if (state.archiveClaims.has(key)) return false;
    state.archiveClaims.add(key);
    return true;
  }),
  finish: vi.fn(async () => {}),
}));

vi.mock("#server/repositories/backlink-snapshot.repo", () => ({
  lastScheduledDays: vi.fn(async () => new Map<number, string>()),
}));

vi.mock("#server/repositories/project.repo", () => ({
  listWithBacklinkArchive: vi.fn(async () => []),
}));

vi.mock("#server/repositories/spend-skip.repo", () => ({
  recordSkips: vi.fn(async () => {}),
}));

vi.mock("#server/repositories/domain-watch.repo", () => ({
  findInterval: vi.fn(async () => state.watchInterval),
  setInterval: vi.fn(
    async (_projectId: number, interval: "off" | "weekly" | "monthly") => {
      state.watchInterval = interval;
    },
  ),
  listWatched: vi.fn(async () => []),
}));

vi.mock("#server/repositories/domain-metric.repo", () => ({
  lastWatchDay: vi.fn(async () => state.lastWatchDay),
  claim: vi.fn(async () => ({ id: state.nextMetricId() })),
  update: vi.fn(async () => {}),
  release: vi.fn(async () => {}),
  listWatchHistory: vi.fn(async () => []),
}));

vi.mock("#server/services/domain-metrics/notify", () => ({
  mailDomainAlerts: vi.fn(async () => {}),
}));

import { runBacklinkArchiveFor } from "#server/services/backlinks/archive-job";
import { fetchBacklinkSummary } from "#server/services/provider/calls/backlinks";
import { fetchDomainRankOverview } from "#server/services/provider/calls/domain-research";
import { estimateDomain } from "../read";
import {
  estimateDomainWatch,
  runDomainWatchFor,
  setDomainWatch,
} from "../watch";

describe("backlink archive & domain watch shared 6h cache", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    state.reset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("configures backlink_archive and domain_watch with a 6h TTL matching backlinks", () => {
    const SIX_HOURS = 6 * 60 * 60;
    expect(PROVIDER_FEATURES.backlink_archive).toEqual({
      ttlSeconds: SIX_HOURS,
      scheduled: true,
    });
    expect(PROVIDER_FEATURES.domain_watch).toEqual({
      ttlSeconds: SIX_HOURS,
      scheduled: true,
    });
    expect(PROVIDER_FEATURES.backlinks.ttlSeconds).toBe(SIX_HOURS);
  });

  it("populates a 6h cache at 04:30 UTC archive run so 05:00 UTC domain watch and same-morning UI views hit for $0", async () => {
    // 04:30 UTC: Backlink Archive runs with cache: "refresh" -> 1 paid summary call ($0.024036).
    vi.setSystemTime(new Date("2026-12-14T04:30:00.000Z"));
    const archiveResult = await runBacklinkArchiveFor(
      state.project.cuid,
      new Date(),
    );
    expect(archiveResult).toEqual({ status: "recorded", day: "2026-12-14" });
    expect(state.sentCalls).toHaveLength(1);
    expect(state.sentCalls[0]!.endpoint).toBe("/v3/backlinks/summary/live");
    expect(state.cacheRows.size).toBe(1);

    const [cachedSummaryRow] = [...state.cacheRows.values()];
    expect(cachedSummaryRow!.feature).toBe("backlink_archive");
    expect(cachedSummaryRow!.expiresAt.toISOString()).toBe(
      "2026-12-14T10:30:00.000Z",
    );

    // 05:00 UTC (30 min later): Domain Watch runs and hits the cached summary ($0 instead of $0.024036).
    vi.setSystemTime(new Date("2026-12-14T05:00:00.000Z"));
    const watchResult = await runDomainWatchFor(state.project.cuid, new Date());
    expect(watchResult).toEqual({ status: "recorded", alerts: 0 });

    const summaryOutboundCalls = state.sentCalls.filter(
      (call) => call.endpoint === "/v3/backlinks/summary/live",
    );
    expect(summaryOutboundCalls).toHaveLength(1);

    const summaryLedger = state.ledgerEntries.filter(
      (entry) => entry.endpoint === "/v3/backlinks/summary/live",
    );
    expect(summaryLedger).toEqual([
      {
        feature: "backlink_archive",
        endpoint: "/v3/backlinks/summary/live",
        costUsd: SUMMARY_COST_USD,
        cached: false,
      },
      {
        feature: "domain_watch",
        endpoint: "/v3/backlinks/summary/live",
        costUsd: 0,
        cached: true,
      },
    ]);

    // 08:00 UTC (3.5h later, past Redis 1h hot-copy cap -> Postgres fallback):
    // Same-morning UI reads hit both summary ($0.024036) and domain rank overview ($0.01212) = $0.036156 saved.
    vi.setSystemTime(new Date("2026-12-14T08:00:00.000Z"));
    const outboundBeforeUi = state.sentCalls.length;

    const uiSummary = await fetchBacklinkSummary(
      {
        actor: "owner_1",
        projectCuid: state.project.cuid,
        feature: "backlinks",
      },
      {
        target: { host: "example.com", path: "", scope: "subdomains" },
        includeSpam: true,
      },
    );
    const uiOverview = await fetchDomainRankOverview(
      {
        actor: "owner_1",
        projectCuid: state.project.cuid,
        feature: "domain_research",
      },
      { host: "example.com", locationCode: 2276, languageCode: "de" },
    );

    expect(uiSummary.cached).toBe(true);
    expect(uiSummary.costUsd).toBe(0);
    expect(uiOverview.cached).toBe(true);
    expect(uiOverview.costUsd).toBe(0);
    expect(state.sentCalls).toHaveLength(outboundBeforeUi);
  });

  it("keeps estimateDomainWatch and setDomainWatch quoting the full uncached recurring cost even when morning cache is warm", async () => {
    // Warm every cache entry via 04:30 archive + 05:00 domain watch.
    vi.setSystemTime(new Date("2026-12-14T04:30:00.000Z"));
    await runBacklinkArchiveFor(state.project.cuid, new Date());
    vi.setSystemTime(new Date("2026-12-14T05:00:00.000Z"));
    await runDomainWatchFor(state.project.cuid, new Date());

    // Confirm that a cache-aware one-off estimate would indeed be $0 right now.
    vi.setSystemTime(new Date("2026-12-14T06:00:00.000Z"));
    const cachedOneOff = await estimateDomain({
      actor: "owner_1",
      projectCuid: state.project.cuid,
      host: "example.com",
      market: { locationCode: 2276, languageCode: "de" },
      features: { labs: "domain_watch", links: "domain_watch" },
      withBacklinks: true,
      withLinks: true,
    });
    expect(cachedOneOff.expectedUsd).toBe(0);
    expect(cachedOneOff.maxUsd).toBe(0);

    // Recurring watch quotes MUST ignore the warm cache and show the full cost.
    const monthly = await estimateDomainWatch(
      "owner_1",
      state.project.cuid,
      "monthly",
    );
    expect(monthly.expectedUsd).toBeCloseTo(SINGLE_WATCH_RUN_USD, 6);
    expect(monthly.maxUsd).toBeCloseTo(SINGLE_WATCH_RUN_USD, 6);

    const weekly = await estimateDomainWatch(
      "owner_1",
      state.project.cuid,
      "weekly",
    );
    expect(weekly.expectedUsd).toBeCloseTo(5 * SINGLE_WATCH_RUN_USD, 6);
    expect(weekly.maxUsd).toBeCloseTo(5 * SINGLE_WATCH_RUN_USD, 6);

    // Enabling the watch during the warm window must enforce the uncached ceiling.
    state.watchInterval = "off";
    await expect(
      setDomainWatch("owner_1", state.project.cuid, {
        interval: "weekly",
        maxCostUsd: 0.01,
      }),
    ).rejects.toMatchObject({
      statusCode: 422,
      data: { code: "cost_above_max" },
    });
  });

  it("expires the cached summary after 6h so later runs never serve stale data, and archive always refreshes", async () => {
    vi.setSystemTime(new Date("2026-12-14T04:30:00.000Z"));
    await runBacklinkArchiveFor(state.project.cuid, new Date());
    expect(state.sentCalls).toHaveLength(1);

    // 6h + 1s later (10:30:01 UTC): cache is expired -> domain_watch fetches fresh.
    vi.setSystemTime(new Date("2026-12-14T10:30:01.000Z"));
    state.summaryBacklinksCount = 1350;
    const afterExpiry = await fetchBacklinkSummary(
      {
        actor: asSystem("domain-watch"),
        projectCuid: state.project.cuid,
        feature: "domain_watch",
      },
      {
        target: { host: "example.com", path: "", scope: "subdomains" },
        includeSpam: true,
      },
    );
    expect(afterExpiry.cached).toBe(false);
    expect(afterExpiry.costUsd).toBe(SUMMARY_COST_USD);
    expect(afterExpiry.data.values.backlinks).toBe(1350);
    expect(state.sentCalls).toHaveLength(2);

    // Next day at 04:15 UTC: even if a manual UI call warmed the cache 15 min
    // before the archive cron, the 04:30 UTC archive run passes cache: "refresh"
    // and overwrites the cache with a fresh response.
    vi.setSystemTime(new Date("2026-12-15T04:15:00.000Z"));
    state.summaryBacklinksCount = 1400;
    await fetchBacklinkSummary(
      {
        actor: "owner_1",
        projectCuid: state.project.cuid,
        feature: "backlinks",
      },
      {
        target: { host: "example.com", path: "", scope: "subdomains" },
        includeSpam: true,
      },
    );
    expect(state.sentCalls).toHaveLength(3);

    vi.setSystemTime(new Date("2026-12-15T04:30:00.000Z"));
    state.summaryBacklinksCount = 1450;
    const nextDayArchive = await runBacklinkArchiveFor(
      state.project.cuid,
      new Date(),
    );
    expect(nextDayArchive).toEqual({ status: "recorded", day: "2026-12-15" });
    expect(state.sentCalls).toHaveLength(4);

    // Verify the overwritten cache entry holds the fresh 04:30 UTC snapshot with a new 6h expiry.
    vi.setSystemTime(new Date("2026-12-15T05:00:00.000Z"));
    const nextDayWatch = await fetchBacklinkSummary(
      {
        actor: asSystem("domain-watch"),
        projectCuid: state.project.cuid,
        feature: "domain_watch",
      },
      {
        target: { host: "example.com", path: "", scope: "subdomains" },
        includeSpam: true,
      },
    );
    expect(nextDayWatch.cached).toBe(true);
    expect(nextDayWatch.costUsd).toBe(0);
    expect(nextDayWatch.data.values.backlinks).toBe(1450);
    expect(state.sentCalls).toHaveLength(4);
  });
});
