import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  upsertSearchVolume: vi.fn(async () => {}),
  recordWorkerTaskEvent: vi.fn(async () => {}),
}));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  selectPendingVolumeUnits: vi.fn(),
  upsertSearchVolume: mocks.upsertSearchVolume,
}));
vi.mock("#server/services/observability/worker-task-audit", () => ({
  recordWorkerTaskEvent: mocks.recordWorkerTaskEvent,
}));

const { importVolumeResult } = await import("../import");
const { recordEmptySearchVolumes } = await import("../volume-pending");

describe("importVolumeResult", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("writes monthly null sentinels for keywords omitted from a 20000 result", async () => {
    const payload = {
      tasks: [
        {
          id: "vol-1",
          status_code: 20000,
          status_message: "Ok.",
          data: {
            api: "keywords_data",
            function: "search_volume",
            location_code: 2276,
            language_code: "de",
            keywords: ["seo tool", "Obscure  Niche", "no volume term"],
          },
          result: [
            {
              keyword: "SEO Tool",
              search_volume: 1200,
              cpc: 2.5,
              competition_index: 45,
              competition: "MEDIUM",
              low_top_of_page_bid: 1.1,
              high_top_of_page_bid: 3.9,
              monthly_searches: [
                { year: 2026, month: 11, search_volume: 1200 },
              ],
            },
          ],
        },
      ],
    };

    const result = await importVolumeResult(payload);

    expect(result).toEqual({
      rows: 1,
      upserted: 3,
      skipped: 0,
      omitted: 2,
    });
    expect(mocks.upsertSearchVolume).toHaveBeenCalledTimes(3);
    expect(mocks.upsertSearchVolume).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        normalizedKeyword: "seo tool",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: 1200,
        cpc: 2.5,
        competitionIndex: 45,
        competition: "MEDIUM",
        fetchedAt: expect.any(Date),
      }),
    );
    expect(mocks.upsertSearchVolume).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        normalizedKeyword: "obscure niche",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: null,
        cpc: null,
        competitionIndex: null,
        competition: null,
        lowTopOfPageBid: null,
        highTopOfPageBid: null,
        monthlySearches: null,
        fetchedAt: expect.any(Date),
      }),
    );
    expect(mocks.upsertSearchVolume).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        normalizedKeyword: "no volume term",
        locationCode: 2276,
        languageCode: "de",
        searchVolume: null,
        cpc: null,
        competitionIndex: null,
        competition: null,
        lowTopOfPageBid: null,
        highTopOfPageBid: null,
        monthlySearches: null,
        fetchedAt: expect.any(Date),
      }),
    );
  });

  it("records monthly null sentinels on 40102 (No Search Results) to stop daily re-billing", async () => {
    const payload = {
      tasks: [
        {
          id: "vol-40102",
          status_code: 40102,
          status_message: "No Search Results.",
          data: {
            api: "keywords_data",
            function: "search_volume",
            location_code: 2840,
            language_code: "en",
            keywords: ["ultra specific longtail", "brand new query"],
          },
          result: null,
        },
      ],
    };

    const result = await importVolumeResult(payload);

    expect(result).toEqual({
      rows: 0,
      upserted: 2,
      skipped: 0,
      omitted: 2,
    });
    expect(mocks.upsertSearchVolume).toHaveBeenCalledTimes(2);
    for (const keyword of ["ultra specific longtail", "brand new query"]) {
      expect(mocks.upsertSearchVolume).toHaveBeenCalledWith(
        expect.objectContaining({
          normalizedKeyword: keyword,
          locationCode: 2840,
          languageCode: "en",
          searchVolume: null,
          competition: null,
          competitionIndex: null,
          cpc: null,
          monthlySearches: null,
          fetchedAt: expect.any(Date),
        }),
      );
    }
    expect(mocks.recordWorkerTaskEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "completed",
        taskName: "search-volume-fetch",
        status: "success",
        summary: { rows: 0, upserted: 2, skipped: 0, omitted: 2 },
      }),
    );
  });

  it("writes nothing for in-queue or errored status codes like 40602 or 40501", async () => {
    const result = await importVolumeResult({
      tasks: [
        {
          id: "vol-in-queue",
          status_code: 40602,
          status_message: "Task In Queue.",
          data: {
            location_code: 2276,
            language_code: "de",
            keywords: ["seo tool"],
          },
          result: null,
        },
      ],
    });

    expect(result).toEqual({
      rows: 0,
      upserted: 0,
      skipped: 0,
      omitted: 0,
      notReady: { statusCode: 40602, statusMessage: "Task In Queue." },
    });
    expect(mocks.upsertSearchVolume).not.toHaveBeenCalled();
  });
});

describe("recordEmptySearchVolumes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("upserts a monthly null sentinel row per unit", async () => {
    const now = new Date("2026-12-27T06:00:00Z");
    await recordEmptySearchVolumes(
      [
        {
          normalizedKeyword: "bad, keyword",
          locationCode: 2276,
          languageCode: "de",
        },
      ],
      now,
    );

    expect(mocks.upsertSearchVolume).toHaveBeenCalledTimes(1);
    expect(mocks.upsertSearchVolume).toHaveBeenCalledWith({
      normalizedKeyword: "bad, keyword",
      locationCode: 2276,
      languageCode: "de",
      searchVolume: null,
      cpc: null,
      competitionIndex: null,
      competition: null,
      lowTopOfPageBid: null,
      highTopOfPageBid: null,
      monthlySearches: null,
      fetchedAt: now,
    });
  });
});
