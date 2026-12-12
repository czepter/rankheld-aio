import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  CostAboveMaxError,
  ProviderError,
} from "#server/services/provider/errors";
import { SpendLimitReachedError } from "#server/services/spend/errors";
import { buildPaaLiveBody } from "#server/workers/lib/serp/dataforseo";
import { fetchPaaForMcp, PAA_DAILY_LIMIT } from "../paa-live";

const mocks = vi.hoisted(() => ({
  incr: vi.fn(),
  decr: vi.fn(),
  get: vi.fn(),
  expire: vi.fn(),
  fetchPaaLive: vi.fn(),
  estimate: vi.fn(),
  resolveUnit: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/services/spend/amounts-visible", () => ({
  amountsVisibleTo: async () => true,
}));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}));
vi.mock("#server/infra/redis", () => ({
  getRedis: () => ({
    incr: mocks.incr,
    decr: mocks.decr,
    get: mocks.get,
    expire: mocks.expire,
  }),
}));
vi.mock("#server/services/projects/ownership", () => ({
  requireOwnedProject: async () => ({ id: 1, rootUrl: "https://me.de" }),
}));
vi.mock("#server/repositories/project.repo", () => ({
  findOwnProfileUrlsById: async () => [],
}));
vi.mock("#server/services/dataforseo/reference-data", () => ({
  getLocationByCode: async () => ({ locationName: "Germany" }),
}));
vi.mock("../mcp-keywords", () => ({
  resolveMcpSerpUnit: mocks.resolveUnit,
}));
// The gateway has its own tests; here the call is a stub with an estimate.
vi.mock("#server/services/provider/calls/serp", () => ({
  fetchPaaLive: Object.assign(
    (...args: unknown[]) => mocks.fetchPaaLive(...args),
    { estimate: (...args: unknown[]) => mocks.estimate(...args) },
  ),
}));

const unit = { locationCode: 2276, languageCode: "de", device: "desktop" };

const call = () =>
  fetchPaaForMcp({
    userId: "u1",
    projectCuid: "p1",
    keyword: "Hochzeitslocation Thüringen",
    clickDepth: 4,
  });

const answer = {
  data: {
    featureItems: [
      {
        type: "people_also_ask",
        question: "Wer?",
        domain: "me.de",
        url: "https://me.de/a",
        title: "A",
      },
      { type: "people_also_ask", question: "Wo?", domain: null, url: null },
      { type: "featured_snippet", question: null },
    ],
  },
  costUsd: 0.0026,
  cached: false,
  fetchedAt: new Date("2026-12-11T10:00:00.000Z"),
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.resolveUnit.mockResolvedValue({
    status: "ok",
    unit,
    location: null,
  });
  mocks.incr.mockResolvedValue(1);
  mocks.get.mockResolvedValue(null);
  mocks.estimate.mockResolvedValue({ cached: false });
  mocks.fetchPaaLive.mockResolvedValue(answer);
});

describe("fetchPaaForMcp", () => {
  it("returns the questions with their sources and the cost", async () => {
    await expect(call()).resolves.toMatchObject({
      status: "ok",
      locationName: "Germany",
      costUsd: 0.0026,
      cached: false,
      fetchedAt: "2026-12-11T10:00:00.000Z",
      usedToday: 1,
      questions: [
        { question: "Wer?", source: { domain: "me.de" }, ownSource: true },
        { question: "Wo?", source: null, ownSource: null },
      ],
    });
  });

  it("still serves the last lookup of the day", async () => {
    mocks.incr.mockResolvedValue(PAA_DAILY_LIMIT);
    await expect(call()).resolves.toMatchObject({ status: "ok" });
  });

  it("spends nothing once the daily limit is used up", async () => {
    mocks.incr.mockResolvedValue(PAA_DAILY_LIMIT + 1);
    await expect(call()).resolves.toMatchObject({
      status: "daily_limit_reached",
    });
    expect(mocks.fetchPaaLive).not.toHaveBeenCalled();
  });

  it("spends nothing when the counter is unavailable", async () => {
    mocks.incr.mockRejectedValue(new Error("redis down"));
    await expect(call()).rejects.toThrow("redis down");
    expect(mocks.fetchPaaLive).not.toHaveBeenCalled();
  });

  it("serves a cached answer without using up a lookup, even at the limit", async () => {
    mocks.estimate.mockResolvedValue({ cached: true });
    mocks.get.mockResolvedValue(String(PAA_DAILY_LIMIT));
    mocks.fetchPaaLive.mockResolvedValue({
      ...answer,
      costUsd: 0,
      cached: true,
    });
    await expect(call()).resolves.toMatchObject({
      status: "ok",
      cached: true,
      costUsd: 0,
      usedToday: PAA_DAILY_LIMIT,
    });
    expect(mocks.incr).not.toHaveBeenCalled();
  });

  it("gives the lookup back when the spend guard or the cost cap refuses it", async () => {
    mocks.fetchPaaLive.mockRejectedValueOnce(
      new SpendLimitReachedError("project_month", 1, 1, 0.5, "adhoc"),
    );
    await expect(call()).rejects.toBeInstanceOf(SpendLimitReachedError);
    expect(mocks.decr).toHaveBeenCalledTimes(1);

    mocks.fetchPaaLive.mockRejectedValueOnce(new CostAboveMaxError(0.5, 0.1));
    await expect(call()).rejects.toBeInstanceOf(CostAboveMaxError);
    expect(mocks.decr).toHaveBeenCalledTimes(2);
  });

  it("keeps the lookup used when a request was sent and failed", async () => {
    mocks.fetchPaaLive.mockRejectedValueOnce(
      new ProviderError("provider_failed", "boom", 50000),
    );
    await call();
    expect(mocks.decr).not.toHaveBeenCalled();
  });

  it("does not use up the allowance for an unknown location", async () => {
    mocks.resolveUnit.mockResolvedValue({
      status: "unknown_location_code",
      locationCode: 1,
    });
    await expect(call()).resolves.toMatchObject({
      status: "unknown_location_code",
    });
    expect(mocks.incr).not.toHaveBeenCalled();
  });

  it("reports a failed provider call", async () => {
    mocks.fetchPaaLive.mockRejectedValue(
      new ProviderError("provider_failed", "failed", 40501),
    );
    await expect(call()).resolves.toMatchObject({
      status: "provider_error",
      providerStatusCode: 40501,
    });
  });

  it("lets a provider outage propagate instead of reporting an answer", async () => {
    mocks.fetchPaaLive.mockRejectedValue(
      new ProviderError("provider_out_of_balance", "no balance"),
    );
    await expect(call()).rejects.toMatchObject({
      code: "provider_out_of_balance",
    });
  });

  it("passes the caller's cost cap on to the gateway", async () => {
    await fetchPaaForMcp({
      userId: "u1",
      projectCuid: "p1",
      keyword: "k",
      clickDepth: 4,
      maxCostUsd: 0.01,
    });
    expect(mocks.fetchPaaLive.mock.calls[0]?.[2]).toEqual({ maxCostUsd: 0.01 });
  });
});

describe("buildPaaLiveBody", () => {
  const input = {
    keyword: "k",
    locationCode: 2276,
    languageCode: "de",
    device: "desktop" as const,
  };

  it("asks for clicks only when a click depth is set", () => {
    expect(buildPaaLiveBody({ ...input, clickDepth: 2 })[0]).toMatchObject({
      depth: 10,
      people_also_ask_click_depth: 2,
    });
    expect(buildPaaLiveBody({ ...input, clickDepth: 0 })[0]).not.toHaveProperty(
      "people_also_ask_click_depth",
    );
  });
});
