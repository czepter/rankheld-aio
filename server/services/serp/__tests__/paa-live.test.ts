import { beforeEach, describe, expect, it, vi } from "vitest";

import { buildPaaLiveBody } from "#server/workers/lib/serp/dataforseo";
import { fetchPaaForMcp, PAA_DAILY_LIMIT } from "../paa-live";

const mocks = vi.hoisted(() => ({
  incr: vi.fn(),
  expire: vi.fn(),
  fetchPaaLive: vi.fn(),
  resolveUnit: vi.fn(),
}));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/infra/logger", () => ({
  componentLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}));
vi.mock("#server/infra/redis", () => ({
  getRedis: () => ({ incr: mocks.incr, expire: mocks.expire }),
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
vi.mock("#server/workers/lib/serp/dataforseo", async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import("#server/workers/lib/serp/dataforseo")
    >();
  class FakeProvider extends original.DataForSeoSerpProvider {
    override fetchPaaLive = mocks.fetchPaaLive;
  }
  return { ...original, DataForSeoSerpProvider: FakeProvider };
});

const unit = { locationCode: 2276, languageCode: "de", device: "desktop" };

const call = () =>
  fetchPaaForMcp({
    userId: "u1",
    projectCuid: "p1",
    keyword: "Hochzeitslocation Thüringen",
    clickDepth: 4,
  });

const payload = {
  tasks: [
    {
      status_code: 20000,
      cost: 0.0026,
      result: [
        {
          items: [
            {
              type: "people_also_ask",
              rank_absolute: 3,
              items: [
                {
                  title: "Wer?",
                  expanded_element: [
                    { url: "https://me.de/a", domain: "me.de", title: "A" },
                  ],
                },
                { title: "Wo?" },
              ],
            },
          ],
        },
      ],
    },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.resolveUnit.mockResolvedValue({
    status: "ok",
    unit,
    location: null,
  });
  mocks.incr.mockResolvedValue(1);
  mocks.fetchPaaLive.mockResolvedValue(payload);
});

describe("fetchPaaForMcp", () => {
  it("returns the questions with their sources and the cost", async () => {
    await expect(call()).resolves.toMatchObject({
      status: "ok",
      locationName: "Germany",
      costUsd: 0.0026,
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

  it("reports a failed provider task", async () => {
    mocks.fetchPaaLive.mockResolvedValue({
      tasks: [{ status_code: 40501 }],
    });
    await expect(call()).resolves.toMatchObject({
      status: "provider_error",
      providerStatusCode: 40501,
    });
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
