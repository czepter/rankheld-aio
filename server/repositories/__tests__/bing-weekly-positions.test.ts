import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  select: vi.fn(),
  from: vi.fn(),
  where: vi.fn(),
  groupBy: vi.fn(),
  inArraySpy: vi.fn(),
}));

vi.mock("#server/db", () => ({
  db: {
    select: mocks.select,
  },
}));

vi.mock("drizzle-orm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("drizzle-orm")>();
  return {
    ...actual,
    inArray: (...args: Parameters<typeof actual.inArray>) => {
      mocks.inArraySpy(...args);
      return actual.inArray(...args);
    },
  };
});

const { bingQueryWeekly, bingPageWeekly } =
  await import("#server/db/schema.postgres");
const { impressionPositionsByQueries } =
  await import("#server/repositories/bing-query-weekly.repo");
const { impressionPositionsByUrls } =
  await import("#server/repositories/bing-page-weekly.repo");

describe("bing weekly scoped impression position queries", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.select.mockReturnValue({ from: mocks.from });
    mocks.from.mockReturnValue({ where: mocks.where });
    mocks.where.mockReturnValue({ groupBy: mocks.groupBy });
    mocks.groupBy.mockResolvedValue([]);
  });

  describe("impressionPositionsByQueries", () => {
    it("short-circuits empty query list with zero DB queries", async () => {
      const result = await impressionPositionsByQueries(
        11,
        "2026-03-01",
        "2026-03-22",
        [],
      );

      expect(result).toEqual(new Map());
      expect(mocks.select).not.toHaveBeenCalled();
      expect(mocks.inArraySpy).not.toHaveBeenCalled();
    });

    it("deduplicates queries, queries bing_query_weekly with IN (...), and drops null positions", async () => {
      mocks.groupBy.mockResolvedValue([
        { query: "alpha", impressionPosition: 4.25 },
        { query: "beta", impressionPosition: "12.5" },
        { query: "no-pos", impressionPosition: null },
        { query: "nan-pos", impressionPosition: Number.NaN },
      ]);

      const result = await impressionPositionsByQueries(
        11,
        "2026-03-01",
        "2026-03-22",
        ["alpha", "beta", "alpha", "no-pos", "nan-pos"],
      );

      expect(mocks.select).toHaveBeenCalledTimes(1);
      expect(mocks.from).toHaveBeenCalledWith(bingQueryWeekly);
      expect(mocks.groupBy).toHaveBeenCalledWith(bingQueryWeekly.query);
      expect(mocks.inArraySpy).toHaveBeenCalledTimes(1);
      expect(mocks.inArraySpy).toHaveBeenCalledWith(bingQueryWeekly.query, [
        "alpha",
        "beta",
        "no-pos",
        "nan-pos",
      ]);
      expect(result).toEqual(
        new Map([
          ["alpha", 4.25],
          ["beta", 12.5],
        ]),
      );
    });
  });

  describe("impressionPositionsByUrls", () => {
    it("short-circuits empty URL list with zero DB queries", async () => {
      const result = await impressionPositionsByUrls(
        11,
        "2026-03-01",
        "2026-03-22",
        [],
      );

      expect(result).toEqual(new Map());
      expect(mocks.select).not.toHaveBeenCalled();
      expect(mocks.inArraySpy).not.toHaveBeenCalled();
    });

    it("deduplicates URLs, queries bing_page_weekly with IN (...), and drops null positions", async () => {
      mocks.groupBy.mockResolvedValue([
        { pageUrl: "https://example.com/a", impressionPosition: 3.1 },
        { pageUrl: "https://example.com/b", impressionPosition: "19.8" },
        { pageUrl: "https://example.com/null", impressionPosition: null },
      ]);

      const result = await impressionPositionsByUrls(
        11,
        "2026-03-01",
        "2026-03-22",
        [
          "https://example.com/a",
          "https://example.com/b",
          "https://example.com/a",
          "https://example.com/null",
        ],
      );

      expect(mocks.select).toHaveBeenCalledTimes(1);
      expect(mocks.from).toHaveBeenCalledWith(bingPageWeekly);
      expect(mocks.groupBy).toHaveBeenCalledWith(bingPageWeekly.pageUrl);
      expect(mocks.inArraySpy).toHaveBeenCalledTimes(1);
      expect(mocks.inArraySpy).toHaveBeenCalledWith(bingPageWeekly.pageUrl, [
        "https://example.com/a",
        "https://example.com/b",
        "https://example.com/null",
      ]);
      expect(result).toEqual(
        new Map([
          ["https://example.com/a", 3.1],
          ["https://example.com/b", 19.8],
        ]),
      );
    });
  });
});
