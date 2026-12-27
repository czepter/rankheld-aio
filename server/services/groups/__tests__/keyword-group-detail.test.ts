import { DrizzleQueryError } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getKeywordGroupDetail } from "#server/services/groups/keyword-group-detail";
import { DbUnavailableError } from "#server/utils/db-retry";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

const {
  requireProjectAccessMock,
  findGroupByProjectAndCuidMock,
  listRulesByGroupIdMock,
  listQueryCandidatesByProjectMock,
  listProjectGscPropertyIdsMock,
  listPagesByProjectIdMock,
  trendRowsByQueriesMock,
  pageRowsByQueriesMock,
  historicalPageRowsByQueriesMock,
  queryMetricsByQueriesMock,
} = vi.hoisted(() => ({
  requireProjectAccessMock: vi.fn(),
  findGroupByProjectAndCuidMock: vi.fn(),
  listRulesByGroupIdMock: vi.fn(),
  listQueryCandidatesByProjectMock: vi.fn(),
  listProjectGscPropertyIdsMock: vi.fn(),
  listPagesByProjectIdMock: vi.fn(),
  trendRowsByQueriesMock: vi.fn(),
  pageRowsByQueriesMock: vi.fn(),
  historicalPageRowsByQueriesMock: vi.fn(),
  queryMetricsByQueriesMock: vi.fn(),
}));

vi.mock("#server/services/projects/access", () => ({
  requireProjectAccess: requireProjectAccessMock,
}));

vi.mock("#server/repositories/keyword-group.repo", () => ({
  findGroupByProjectAndCuid: findGroupByProjectAndCuidMock,
  listRulesByGroupId: listRulesByGroupIdMock,
  listQueryCandidatesByProject: listQueryCandidatesByProjectMock,
  listProjectGscPropertyIds: listProjectGscPropertyIdsMock,
  trendRowsByQueries: trendRowsByQueriesMock,
  pageRowsByQueries: pageRowsByQueriesMock,
  historicalPageRowsByQueries: historicalPageRowsByQueriesMock,
  queryMetricsByQueries: queryMetricsByQueriesMock,
}));

vi.mock("#server/repositories/page.repo", () => ({
  listByProjectId: listPagesByProjectIdMock,
}));

/** A dropped connection as production sees it: postgres-js, wrapped by drizzle. */
function transientConnectionError(code = "CONNECTION_CLOSED"): Error {
  const cause = Object.assign(new Error(`write ${code} db:5432`), {
    code,
    errno: code,
    address: "db",
    port: 5432,
  });
  return new DrizzleQueryError("select ...", [], cause);
}

const filters: ProjectPerformanceRequestFilters = {
  range: "28d",
  country: "all",
  startDate: "2026-06-01",
  endDate: "2026-06-28",
};

const NOW = new Date("2026-06-29T00:00:00.000Z");

function seedHappyPathMocks() {
  requireProjectAccessMock.mockResolvedValue({
    id: 42,
    cuid: "proj-1",
    name: "Demo",
  });
  findGroupByProjectAndCuidMock.mockResolvedValue({
    id: 7,
    cuid: "grp-1",
    name: "Brand",
  });
  listRulesByGroupIdMock.mockResolvedValue([
    {
      id: 1,
      cuid: "rule-1",
      groupId: 7,
      mode: "contains",
      term: "rankheld",
      normalizedTerm: "rankheld",
    },
  ]);
  listQueryCandidatesByProjectMock.mockResolvedValue([
    {
      cuid: "q-1",
      query: "rankheld seo",
      normalizedQuery: "rankheld seo",
    },
  ]);
  listProjectGscPropertyIdsMock.mockResolvedValue([101]);
  listPagesByProjectIdMock.mockResolvedValue([
    {
      id: 10,
      cuid: "page-1",
      url: "https://example.com/seo",
      canonicalUrl: null,
      statusCode: 200,
    },
  ]);

  trendRowsByQueriesMock.mockImplementation(
    async (_props, _country, _queries, startDate) => {
      if (startDate === filters.startDate) {
        return [
          {
            date: "2026-06-15",
            clicks: 20,
            impressions: 200,
            position: 4.5,
          },
        ];
      }
      return [
        {
          date: "2026-05-15",
          clicks: 10,
          impressions: 100,
          position: 6.0,
        },
      ];
    },
  );

  pageRowsByQueriesMock.mockImplementation(
    async (_props, _queries, startDate) => {
      if (startDate === filters.startDate) {
        return [
          {
            pageId: 10,
            pageUrl: "https://example.com/seo",
            clicks: 20,
            impressions: 200,
            position: 4.5,
          },
        ];
      }
      return [
        {
          pageId: 10,
          pageUrl: "https://example.com/seo",
          clicks: 10,
          impressions: 100,
          position: 6.0,
        },
      ];
    },
  );

  historicalPageRowsByQueriesMock.mockResolvedValue([
    {
      date: "2026-05-20",
      pageId: 10,
      pageUrl: "https://example.com/seo",
      clicks: 8,
      impressions: 80,
      position: 5.0,
    },
  ]);

  queryMetricsByQueriesMock.mockResolvedValue([
    {
      query: "rankheld seo",
      clicks: 20,
      impressions: 200,
      positionNum: 900,
      positionDenom: 200,
      recentPositionNum: 0,
      recentPositionDenom: 0,
      previousPositionNum: 0,
      previousPositionDenom: 0,
    },
  ]);
}

describe("getKeywordGroupDetail DB retry behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    seedHappyPathMocks();
  });

  it("retries transient connection error on current trendRowsByQueries and succeeds", async () => {
    let currentAttempts = 0;
    trendRowsByQueriesMock.mockImplementation(
      async (_props, _country, _queries, startDate) => {
        if (startDate === filters.startDate) {
          currentAttempts += 1;
          if (currentAttempts === 1) throw transientConnectionError();
          return [
            {
              date: "2026-06-15",
              clicks: 20,
              impressions: 200,
              position: 4.5,
            },
          ];
        }
        return [
          {
            date: "2026-05-15",
            clicks: 10,
            impressions: 100,
            position: 6.0,
          },
        ];
      },
    );

    const result = await getKeywordGroupDetail(
      "user-1",
      "proj-1",
      "grp-1",
      filters,
      NOW,
    );

    expect(currentAttempts).toBe(2);
    expect(result.trend).toHaveLength(1);
    expect(result.trend[0]!.clicks).toBe(20);
  });

  it("retries transient connection error on current pageRowsByQueries and succeeds", async () => {
    let currentAttempts = 0;
    pageRowsByQueriesMock.mockImplementation(
      async (_props, _queries, startDate) => {
        if (startDate === filters.startDate) {
          currentAttempts += 1;
          if (currentAttempts === 1) throw transientConnectionError();
          return [
            {
              pageId: 10,
              pageUrl: "https://example.com/seo",
              clicks: 20,
              impressions: 200,
              position: 4.5,
            },
          ];
        }
        return [
          {
            pageId: 10,
            pageUrl: "https://example.com/seo",
            clicks: 10,
            impressions: 100,
            position: 6.0,
          },
        ];
      },
    );

    const result = await getKeywordGroupDetail(
      "user-1",
      "proj-1",
      "grp-1",
      filters,
      NOW,
    );

    expect(currentAttempts).toBe(2);
    expect(result.pages).toHaveLength(1);
    expect(result.pages[0]!.clicks).toBe(20);
  });

  it("retries transient connection error on historicalPageRowsByQueries and succeeds", async () => {
    historicalPageRowsByQueriesMock
      .mockRejectedValueOnce(transientConnectionError())
      .mockResolvedValueOnce([
        {
          date: "2026-05-20",
          pageId: 10,
          pageUrl: "https://example.com/seo",
          clicks: 8,
          impressions: 80,
          position: 5.0,
        },
      ]);

    const result = await getKeywordGroupDetail(
      "user-1",
      "proj-1",
      "grp-1",
      filters,
      NOW,
    );

    expect(historicalPageRowsByQueriesMock).toHaveBeenCalledTimes(2);
    expect(result.pages).toHaveLength(1);
  });

  it("retries transient connection error on comparison trendRowsByQueries and succeeds", async () => {
    let comparisonAttempts = 0;
    trendRowsByQueriesMock.mockImplementation(
      async (_props, _country, _queries, startDate) => {
        if (startDate !== filters.startDate) {
          comparisonAttempts += 1;
          if (comparisonAttempts === 1) throw transientConnectionError();
          return [
            {
              date: "2026-05-15",
              clicks: 10,
              impressions: 100,
              position: 6.0,
            },
          ];
        }
        return [
          {
            date: "2026-06-15",
            clicks: 20,
            impressions: 200,
            position: 4.5,
          },
        ];
      },
    );

    const result = await getKeywordGroupDetail(
      "user-1",
      "proj-1",
      "grp-1",
      filters,
      NOW,
    );

    expect(comparisonAttempts).toBe(2);
    expect(result.trend).toHaveLength(1);
  });

  it("retries transient connection error on comparison pageRowsByQueries and succeeds", async () => {
    let comparisonAttempts = 0;
    pageRowsByQueriesMock.mockImplementation(
      async (_props, _queries, startDate) => {
        if (startDate !== filters.startDate) {
          comparisonAttempts += 1;
          if (comparisonAttempts === 1) throw transientConnectionError();
          return [
            {
              pageId: 10,
              pageUrl: "https://example.com/seo",
              clicks: 10,
              impressions: 100,
              position: 6.0,
            },
          ];
        }
        return [
          {
            pageId: 10,
            pageUrl: "https://example.com/seo",
            clicks: 20,
            impressions: 200,
            position: 4.5,
          },
        ];
      },
    );

    const result = await getKeywordGroupDetail(
      "user-1",
      "proj-1",
      "grp-1",
      filters,
      NOW,
    );

    expect(comparisonAttempts).toBe(2);
    expect(result.pages).toHaveLength(1);
  });

  it("retries transient connection error on queryMetricsByQueries and succeeds", async () => {
    queryMetricsByQueriesMock
      .mockRejectedValueOnce(transientConnectionError())
      .mockResolvedValueOnce([
        {
          query: "rankheld seo",
          clicks: 20,
          impressions: 200,
          positionNum: 900,
          positionDenom: 200,
          recentPositionNum: 0,
          recentPositionDenom: 0,
          previousPositionNum: 0,
          previousPositionDenom: 0,
        },
      ]);

    const result = await getKeywordGroupDetail(
      "user-1",
      "proj-1",
      "grp-1",
      filters,
      NOW,
    );

    expect(queryMetricsByQueriesMock).toHaveBeenCalledTimes(2);
    expect(result.members).toHaveLength(1);
    expect(result.members[0]!.clicks).toBe(20);
  });

  it("propagates DbUnavailableError when retries are exhausted instead of returning an empty result", async () => {
    historicalPageRowsByQueriesMock.mockRejectedValue(
      transientConnectionError(),
    );

    await expect(
      getKeywordGroupDetail("user-1", "proj-1", "grp-1", filters, NOW),
    ).rejects.toBeInstanceOf(DbUnavailableError);

    // 1 initial attempt + 2 retries = 3 total attempts
    expect(historicalPageRowsByQueriesMock).toHaveBeenCalledTimes(3);
  });

  it("propagates non-transient errors immediately without retrying", async () => {
    const syntaxError = Object.assign(new Error("syntax error"), {
      code: "42601",
    });
    historicalPageRowsByQueriesMock.mockRejectedValue(syntaxError);

    await expect(
      getKeywordGroupDetail("user-1", "proj-1", "grp-1", filters, NOW),
    ).rejects.toBe(syntaxError);

    expect(historicalPageRowsByQueriesMock).toHaveBeenCalledTimes(1);
  });

  const lookups = [
    ["requireProjectAccess", requireProjectAccessMock],
    ["findGroupByProjectAndCuid", findGroupByProjectAndCuidMock],
    ["listRulesByGroupId", listRulesByGroupIdMock],
    ["listQueryCandidatesByProject", listQueryCandidatesByProjectMock],
    ["listProjectGscPropertyIds", listProjectGscPropertyIdsMock],
    ["listByProjectId (pages)", listPagesByProjectIdMock],
  ] as const;

  it.each(lookups)("retries a closed connection on %s", async (_name, mock) => {
    mock.mockRejectedValueOnce(transientConnectionError());

    const result = await getKeywordGroupDetail(
      "user-1",
      "proj-1",
      "grp-1",
      filters,
      NOW,
    );

    expect(result.members).toHaveLength(1);
    expect(result.trend).toHaveLength(1);
  });

  it.each(["ECONNRESET", "ECONNREFUSED", "EPIPE", "57P01"])(
    "retries %s",
    async (code) => {
      historicalPageRowsByQueriesMock.mockRejectedValueOnce(
        transientConnectionError(code),
      );

      await getKeywordGroupDetail("user-1", "proj-1", "grp-1", filters, NOW);

      expect(historicalPageRowsByQueriesMock).toHaveBeenCalledTimes(2);
    },
  );
});
