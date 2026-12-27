import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildProjectKeywordQueryMetadata,
  refreshProjectKeywordQueriesForProject,
  refreshProjectKeywordQueriesFromGsc,
} from "#server/services/gsc/keyword-queries-refresh";

const mocks = vi.hoisted(() => ({
  findAllByProjectId: vi.fn(),
  aggregateQueryDatesByProperties: vi.fn(),
  aggregateQueryPageDatesByProperties: vi.fn(),
  upsertKeywordQueriesChunk: vi.fn(),
  listByProjectId: vi.fn(),
}));

vi.mock("#server/repositories/gsc-property.repo", () => ({
  findAllByProjectId: mocks.findAllByProjectId,
}));

vi.mock("#server/repositories/keyword-query.repo", () => ({
  aggregateQueryDatesByProperties: mocks.aggregateQueryDatesByProperties,
  aggregateQueryPageDatesByProperties:
    mocks.aggregateQueryPageDatesByProperties,
  upsertKeywordQueriesChunk: mocks.upsertKeywordQueriesChunk,
  listByProjectId: mocks.listByProjectId,
}));

describe("keyword-queries-refresh", () => {
  beforeEach(() => {
    for (const fn of Object.values(mocks)) {
      fn.mockReset();
    }
    mocks.findAllByProjectId.mockResolvedValue([{ id: 10 }, { id: 11 }]);
    mocks.aggregateQueryDatesByProperties.mockResolvedValue([]);
    mocks.aggregateQueryPageDatesByProperties.mockResolvedValue([]);
    mocks.upsertKeywordQueriesChunk.mockResolvedValue(undefined);
    mocks.listByProjectId.mockImplementation(() => {
      throw new Error("listByProjectId must NOT be called during refresh");
    });
  });

  describe("refreshProjectKeywordQueriesFromGsc", () => {
    it("returns { upsertedCount: 0 } without querying when propertyIds is empty", async () => {
      const result = await refreshProjectKeywordQueriesFromGsc({
        projectId: 42,
        propertyIds: [],
        startDate: "2026-07-01",
        endDate: "2026-07-05",
      });

      expect(result).toEqual({ upsertedCount: 0 });
      expect(mocks.aggregateQueryDatesByProperties).not.toHaveBeenCalled();
      expect(mocks.aggregateQueryPageDatesByProperties).not.toHaveBeenCalled();
      expect(mocks.upsertKeywordQueriesChunk).not.toHaveBeenCalled();
      expect(mocks.listByProjectId).not.toHaveBeenCalled();
    });

    it("passes bounded range to both aggregations, merges dates and earliest casing, chunks upserts, and never calls listByProjectId", async () => {
      mocks.aggregateQueryDatesByProperties.mockResolvedValueOnce([
        {
          query: "  SEO   Tool ",
          firstSeenDate: "2026-07-03",
          lastSeenDate: "2026-07-05",
        },
        {
          query: "   ",
          firstSeenDate: "2026-07-01",
          lastSeenDate: "2026-07-02",
        },
      ]);
      mocks.aggregateQueryPageDatesByProperties.mockResolvedValueOnce([
        {
          query: "seo tool",
          firstSeenDate: "2026-07-01",
          lastSeenDate: "2026-07-04",
        },
        {
          query: "Alpha Query",
          firstSeenDate: "2026-07-02",
          lastSeenDate: "2026-07-02",
        },
      ]);

      const result = await refreshProjectKeywordQueriesFromGsc({
        projectId: 42,
        propertyIds: [10],
        startDate: "2026-07-01",
        endDate: "2026-07-05",
      });

      expect(result).toEqual({ upsertedCount: 2 });
      expect(mocks.aggregateQueryDatesByProperties).toHaveBeenCalledWith([10], {
        startDate: "2026-07-01",
        endDate: "2026-07-05",
      });
      expect(mocks.aggregateQueryPageDatesByProperties).toHaveBeenCalledWith(
        [10],
        {
          startDate: "2026-07-01",
          endDate: "2026-07-05",
        },
      );
      expect(mocks.upsertKeywordQueriesChunk).toHaveBeenCalledTimes(1);
      expect(mocks.upsertKeywordQueriesChunk).toHaveBeenCalledWith(42, [
        {
          query: "Alpha Query",
          normalizedQuery: "alpha query",
          firstSeenDate: "2026-07-02",
          lastSeenDate: "2026-07-02",
        },
        {
          query: "seo tool",
          normalizedQuery: "seo tool",
          firstSeenDate: "2026-07-01",
          lastSeenDate: "2026-07-05",
        },
      ]);
      expect(mocks.listByProjectId).not.toHaveBeenCalled();
    });

    it("passes undefined range when startDate and endDate are omitted and chunks above 500 rows", async () => {
      const rows = Array.from({ length: 502 }, (_, i) => ({
        query: `query-${String(i).padStart(4, "0")}`,
        firstSeenDate: "2026-07-01",
        lastSeenDate: "2026-07-02",
      }));
      mocks.aggregateQueryDatesByProperties.mockResolvedValueOnce(rows);
      mocks.aggregateQueryPageDatesByProperties.mockResolvedValueOnce([]);

      const result = await refreshProjectKeywordQueriesFromGsc({
        projectId: 42,
        propertyIds: [10, 11],
      });

      expect(result).toEqual({ upsertedCount: 502 });
      expect(mocks.aggregateQueryDatesByProperties).toHaveBeenCalledWith(
        [10, 11],
        undefined,
      );
      expect(mocks.aggregateQueryPageDatesByProperties).toHaveBeenCalledWith(
        [10, 11],
        undefined,
      );
      expect(mocks.upsertKeywordQueriesChunk).toHaveBeenCalledTimes(2);
      expect(mocks.upsertKeywordQueriesChunk.mock.calls[0]![1]).toHaveLength(
        500,
      );
      expect(mocks.upsertKeywordQueriesChunk.mock.calls[1]![1]).toHaveLength(2);
      expect(mocks.listByProjectId).not.toHaveBeenCalled();
    });
  });

  describe("refreshProjectKeywordQueriesForProject", () => {
    it("uses provided propertyIds without querying gscPropertyRepo", async () => {
      const result = await refreshProjectKeywordQueriesForProject(42, {
        startDate: "2026-07-10",
        endDate: "2026-07-15",
        propertyIds: [99],
      });

      expect(result).toEqual({ upsertedCount: 0 });
      expect(mocks.findAllByProjectId).not.toHaveBeenCalled();
      expect(mocks.aggregateQueryDatesByProperties).toHaveBeenCalledWith([99], {
        startDate: "2026-07-10",
        endDate: "2026-07-15",
      });
      expect(mocks.listByProjectId).not.toHaveBeenCalled();
    });

    it("falls back to gscPropertyRepo.findAllByProjectId when propertyIds is omitted", async () => {
      await refreshProjectKeywordQueriesForProject(42, {
        startDate: "2026-07-10",
        endDate: "2026-07-15",
      });

      expect(mocks.findAllByProjectId).toHaveBeenCalledWith(42);
      expect(mocks.aggregateQueryDatesByProperties).toHaveBeenCalledWith(
        [10, 11],
        {
          startDate: "2026-07-10",
          endDate: "2026-07-15",
        },
      );
      expect(mocks.listByProjectId).not.toHaveBeenCalled();
    });
  });

  describe("buildProjectKeywordQueryMetadata", () => {
    it("remains exported and computes target page metadata for direct callers", () => {
      const result = buildProjectKeywordQueryMetadata({
        queryRows: [{ query: "SEO Tool", date: "2026-07-01" }],
        queryPageRows: [
          {
            query: "seo tool",
            date: "2026-07-02",
            pageId: 1,
            pageUrl: "https://example.com/a",
            clicks: 5,
            impressions: 100,
            position: 4,
          },
          {
            query: "seo tool",
            date: "2026-07-03",
            pageId: 2,
            pageUrl: "https://example.com/b",
            clicks: 12,
            impressions: 80,
            position: 2,
          },
        ],
      });

      expect(result).toEqual([
        {
          query: "SEO Tool",
          normalizedQuery: "seo tool",
          firstSeenDate: "2026-07-01",
          lastSeenDate: "2026-07-03",
          targetPageId: 2,
          targetPageUrl: "https://example.com/b",
        },
      ]);
    });
  });
});
