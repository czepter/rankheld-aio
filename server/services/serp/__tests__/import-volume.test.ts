import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  upsertSearchVolume: vi.fn(async () => {}),
  upsertSearchVolumes: vi.fn(async () => {}),
  recordWorkerTaskEvent: vi.fn(async () => {}),
}));

vi.mock("#server/db", () => ({ db: {} }));
vi.mock("#server/repositories/serp-keyword.repo", () => ({
  selectPendingVolumeUnits: vi.fn(),
  upsertSearchVolume: mocks.upsertSearchVolume,
  upsertSearchVolumes: mocks.upsertSearchVolumes,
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

  it("writes returned rows and monthly null sentinels in a single batch call on 20000", async () => {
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
    expect(mocks.upsertSearchVolume).not.toHaveBeenCalled();
    expect(mocks.upsertSearchVolumes).toHaveBeenCalledTimes(1);
    expect(mocks.upsertSearchVolumes).toHaveBeenCalledWith([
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
    ]);
  });

  it("records monthly null sentinels on 40102 (No Search Results) in one batch call", async () => {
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
    expect(mocks.upsertSearchVolumes).toHaveBeenCalledTimes(1);
    expect(mocks.upsertSearchVolumes).toHaveBeenCalledWith([
      expect.objectContaining({
        normalizedKeyword: "ultra specific longtail",
        locationCode: 2840,
        languageCode: "en",
        searchVolume: null,
        competition: null,
        competitionIndex: null,
        cpc: null,
        monthlySearches: null,
        fetchedAt: expect.any(Date),
      }),
      expect.objectContaining({
        normalizedKeyword: "brand new query",
        locationCode: 2840,
        languageCode: "en",
        searchVolume: null,
        competition: null,
        competitionIndex: null,
        cpc: null,
        monthlySearches: null,
        fetchedAt: expect.any(Date),
      }),
    ]);
    expect(mocks.recordWorkerTaskEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "completed",
        taskName: "search-volume-fetch",
        status: "success",
        summary: { rows: 0, upserted: 2, skipped: 0, omitted: 2 },
      }),
    );
  });

  it("deduplicates returned rows sharing a normalized key (last-write-wins) and lets returned rows beat omitted sentinels", async () => {
    const payload = {
      tasks: [
        {
          id: "vol-dup",
          status_code: 20000,
          status_message: "Ok.",
          data: {
            api: "keywords_data",
            function: "search_volume",
            location_code: 2276,
            language_code: "de",
            keywords: ["SEO Tool", "seo  tool", "only omitted"],
          },
          result: [
            {
              keyword: "SEO Tool",
              search_volume: 100,
              cpc: 1.0,
              competition_index: 10,
              competition: "LOW",
              low_top_of_page_bid: 0.5,
              high_top_of_page_bid: 1.5,
              monthly_searches: [],
            },
            {
              keyword: "seo  tool",
              search_volume: 250,
              cpc: 2.0,
              competition_index: 20,
              competition: "MEDIUM",
              low_top_of_page_bid: 0.8,
              high_top_of_page_bid: 2.2,
              monthly_searches: [],
            },
            {
              keyword: "   ",
              search_volume: 999,
            },
          ],
        },
      ],
    };

    const result = await importVolumeResult(payload);

    expect(result).toEqual({
      rows: 3,
      upserted: 2,
      skipped: 1,
      omitted: 1,
    });
    expect(mocks.upsertSearchVolumes).toHaveBeenCalledTimes(1);
    expect(mocks.upsertSearchVolumes).toHaveBeenCalledWith([
      expect.objectContaining({
        normalizedKeyword: "seo tool",
        searchVolume: 250,
        cpc: 2.0,
        competition: "MEDIUM",
      }),
      expect.objectContaining({
        normalizedKeyword: "only omitted",
        searchVolume: null,
      }),
    ]);
  });

  it("passes 1,000 volume keywords to upsertSearchVolumes in a single service call", async () => {
    const keywords = Array.from({ length: 1_000 }, (_, i) => `keyword ${i}`);
    const payload = {
      tasks: [
        {
          id: "vol-1000",
          status_code: 20000,
          status_message: "Ok.",
          data: {
            api: "keywords_data",
            function: "search_volume",
            location_code: 2276,
            language_code: "de",
            keywords,
          },
          result: keywords.slice(0, 800).map((keyword, idx) => ({
            keyword,
            search_volume: idx + 1,
            cpc: 1.5,
            competition_index: 30,
            competition: "LOW",
            low_top_of_page_bid: 0.5,
            high_top_of_page_bid: 1.5,
            monthly_searches: [],
          })),
        },
      ],
    };

    const result = await importVolumeResult(payload);

    expect(result).toEqual({
      rows: 800,
      upserted: 1_000,
      skipped: 0,
      omitted: 200,
    });
    expect(mocks.upsertSearchVolumes).toHaveBeenCalledTimes(1);
    const passedRows = mocks.upsertSearchVolumes.mock.calls[0]![0];
    expect(passedRows).toHaveLength(1_000);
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
    expect(mocks.upsertSearchVolumes).not.toHaveBeenCalled();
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
