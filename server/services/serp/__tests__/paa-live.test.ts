import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  CostAboveMaxError,
  ProviderError,
} from "#server/services/provider/errors";
import { SpendLimitReachedError } from "#server/services/spend/errors";
import { buildPaaLiveBody } from "#server/workers/lib/serp/dataforseo";
import { ServiceError } from "#server/services/errors";
import {
  estimatePaaLookup,
  fetchPaaLookup,
  PAA_DAILY_LIMIT,
} from "../paa-live";

const mocks = vi.hoisted(() => ({
  incr: vi.fn(),
  decr: vi.fn(),
  get: vi.fn(),
  expire: vi.fn(),
  fetchPaaLive: vi.fn(),
  estimate: vi.fn(),
  resolveUnit: vi.fn(),
  record: vi.fn(),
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
vi.mock("../paa-lookups", () => ({
  recordPaaLookup: (...args: unknown[]) => mocks.record(...args),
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
  fetchPaaLookup({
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
  answerKey: "key-1",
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
  mocks.record.mockResolvedValue("search-1");
});

describe("fetchPaaLookup", () => {
  it("keeps the paid lookup and hands out its id", async () => {
    await expect(call()).resolves.toMatchObject({ searchCuid: "search-1" });
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 1,
        questionCount: 2,
        costUsd: 0.0026,
        answerKey: "key-1",
        params: expect.objectContaining({ clickDepth: 4, locationCode: 2276 }),
      }),
    );
  });

  it("adds nothing to the cost of a lookup served from the cache", async () => {
    mocks.estimate.mockResolvedValue({ cached: true });
    mocks.fetchPaaLive.mockResolvedValue({
      ...answer,
      costUsd: 0.0026,
      cached: true,
    });
    await call();
    expect(mocks.record).toHaveBeenCalledWith(
      expect.objectContaining({ costUsd: 0 }),
    );
  });

  it("still answers when the lookup could not be recorded", async () => {
    mocks.record.mockResolvedValue(null);
    await expect(call()).resolves.toMatchObject({
      status: "ok",
      searchCuid: null,
    });
  });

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
    await fetchPaaLookup({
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

describe("estimatePaaLookup", () => {
  const ask = () =>
    estimatePaaLookup({
      userId: "u1",
      projectCuid: "p1",
      keyword: "Hochzeitslocation Thüringen",
      clickDepth: 4,
    });

  it("prices the lookup without using one of today's lookups", async () => {
    mocks.estimate.mockResolvedValue({
      cached: false,
      expectedUsd: 0.0046,
      maxUsd: 0.0046,
      units: 1,
      assumptions: [],
    });
    mocks.get.mockResolvedValue("7");
    await expect(ask()).resolves.toMatchObject({
      expectedUsd: 0.0046,
      maxUsd: 0.0046,
      cached: false,
      usedToday: 7,
      dailyLimit: PAA_DAILY_LIMIT,
    });
    expect(mocks.incr).not.toHaveBeenCalled();
    expect(mocks.fetchPaaLive).not.toHaveBeenCalled();
  });

  it("reports a lookup the cache holds as cached", async () => {
    mocks.estimate.mockResolvedValue({
      cached: true,
      expectedUsd: 0,
      maxUsd: 0,
      units: 0,
      assumptions: [],
    });
    await expect(ask()).resolves.toMatchObject({ cached: true, maxUsd: 0 });
  });

  it("refuses a market the reference lists do not know", async () => {
    mocks.resolveUnit.mockResolvedValue({
      status: "unknown_location_code",
      locationCode: 1,
    });
    await expect(ask()).rejects.toMatchObject({
      statusCode: 400,
      data: { code: "unknown_location_code" },
    });
    await expect(ask()).rejects.toBeInstanceOf(ServiceError);
  });
});
