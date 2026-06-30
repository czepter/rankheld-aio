import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  type Column = { table: string; name: string };
  type Condition =
    | { op: "and"; conditions: Condition[] }
    | { op: "eq"; field: Column; value: unknown }
    | { op: "inArray"; field: Column; values: unknown[] };
  type Row = Record<string, unknown>;

  const column = (table: string, name: string): Column => ({ table, name });
  const table = (name: string, columns: string[]) => ({
    _name: name,
    ...Object.fromEntries(columns.map((key) => [key, column(name, key)])),
  });

  const schema = {
    projects: table("projects", ["id", "cuid", "userId"]),
    pages: table("pages", [
      "id",
      "projectId",
      "cuid",
      "url",
      "canonicalUrl",
      "metaRobots",
      "robotsBlocked",
      "firstSeenDate",
      "createdAt",
      "statusCode",
      "lastStatusCheckAt",
    ]),
    pageStateEvents: table("pageStateEvents", [
      "pageId",
      "projectId",
      "capturedAt",
      "statusCode",
      "redirectChain",
      "finalUrl",
      "canonicalUrl",
      "metaRobots",
      "robotsBlocked",
      "errorMessage",
    ]),
    projectGscProperties: table("projectGscProperties", [
      "id",
      "projectId",
    ]),
    sitemapUrlMembershipEvents: table("sitemapUrlMembershipEvents", [
      "projectId",
      "pageUrl",
      "event",
      "capturedAt",
      "sitemapId",
    ]),
    gscDailyPage: table("gscDailyPage", []),
    gscDailyPageCountry: table("gscDailyPageCountry", []),
    gscDailyQueryPage: table("gscDailyQueryPage", []),
    keywordQueries: table("keywordQueries", []),
    unassignedKeywordPageDaily: table("unassignedKeywordPageDaily", []),
  };

  const state: Record<string, Row[]> = {
    projects: [],
    pages: [],
    pageStateEvents: [],
    projectGscProperties: [],
    sitemapUrlMembershipEvents: [],
  };

  const valueForColumn = (row: Row, column: Column) => row[column.name];

  const matches = (row: Row, condition: Condition | undefined): boolean => {
    if (!condition) return true;

    if (condition.op === "and") {
      return condition.conditions.every((child) => matches(row, child));
    }

    if (condition.op === "eq") {
      return valueForColumn(row, condition.field) === condition.value;
    }

    return condition.values.includes(valueForColumn(row, condition.field));
  };

  const rowsForTable = (selectedTable: { _name?: string }) =>
    state[selectedTable._name ?? ""] ?? [];

  const createQuery = () => {
    let selectedTable: { _name?: string } | undefined;
    let whereCondition: Condition | undefined;
    let limitCount: number | undefined;

    const query = {
      from(inputTable: { _name?: string }) {
        selectedTable = inputTable;
        return query;
      },
      where(condition: Condition) {
        whereCondition = condition;
        return query;
      },
      orderBy() {
        return query;
      },
      limit(count: number) {
        limitCount = count;
        return query;
      },
      async execute() {
        const rows = rowsForTable(selectedTable ?? {})
          .filter((row) => matches(row, whereCondition))
          .sort((a, b) => {
            if (selectedTable?._name !== "pageStateEvents") return 0;
            return String(b.capturedAt).localeCompare(String(a.capturedAt));
          });

        return typeof limitCount === "number"
          ? rows.slice(0, limitCount)
          : rows;
      },
    };

    return query;
  };

  return {
    authGetSession: vi.fn(),
    db: {
      select: vi.fn(createQuery),
    },
    schema,
    state,
    drizzle: {
      and: (...conditions: Condition[]) => ({ op: "and", conditions }),
      desc: (field: Column) => ({ op: "desc", field }),
      eq: (field: Column, value: unknown) => ({ op: "eq", field, value }),
      gte: vi.fn(),
      inArray: (field: Column, values: unknown[]) => ({
        op: "inArray",
        field,
        values,
      }),
      lte: vi.fn(),
      or: vi.fn(),
      sql: vi.fn(),
    },
  };
});

vi.mock("#server/db", () => ({
  db: mocks.db,
}));

vi.mock("#server/db/schema.postgres", () => mocks.schema);

vi.mock("#server/utils/auth", () => ({
  auth: {
    api: {
      getSession: mocks.authGetSession,
    },
  },
}));

vi.mock("drizzle-orm", () => mocks.drizzle);

vi.mock("#server/utils/project-performance-filters", () => ({
  getProjectPerformanceComparisonDateRange: () => ({
    startDate: "2026-03-01",
    endDate: "2026-03-31",
    country: "all",
  }),
  getProjectPerformanceRequestFilters: () => ({
    startDate: "2026-04-01",
    endDate: "2026-04-30",
    country: "all",
  }),
}));

describe("project page detail status events", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubGlobal("defineEventHandler", (handler: unknown) => handler);
    vi.stubGlobal("getRouterParams", () => ({
      cuid: "project-cuid",
      slug: "story-cuid",
    }));
    vi.stubGlobal("createError", (input: { statusCode: number }) =>
      Object.assign(new Error(String(input.statusCode)), input),
    );

    mocks.authGetSession.mockResolvedValue({ user: { id: "user-1" } });
    mocks.state.projects = [
      { id: 10, cuid: "project-cuid", userId: "user-1" },
    ];
    mocks.state.pages = [
      {
        id: 101,
        projectId: 10,
        cuid: "story-cuid",
        url: "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/",
        canonicalUrl:
          "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/",
        metaRobots: "index, follow",
        robotsBlocked: false,
        firstSeenDate: "2026-06-11",
        createdAt: "2026-06-11T00:00:00.000Z",
        statusCode: 200,
        lastStatusCheckAt: "2026-06-30T02:00:00.000Z",
      },
      {
        id: 102,
        projectId: 10,
        cuid: "old-slug-cuid",
        url: "https://50mm-freunde.de/bayrische-jagdhuettenhochzeit-in-thueringen/",
        canonicalUrl:
          "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/",
        metaRobots: "index, follow",
        robotsBlocked: false,
        firstSeenDate: "2026-06-11",
        createdAt: "2026-06-11T00:00:00.000Z",
        statusCode: 301,
        lastStatusCheckAt: "2026-06-30T03:00:00.000Z",
      },
    ];
    mocks.state.pageStateEvents = [
      {
        pageId: 102,
        projectId: 10,
        capturedAt: "2026-06-30T03:00:00.000Z",
        statusCode: 301,
        redirectChain: [],
        finalUrl:
          "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/",
        canonicalUrl:
          "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/",
        metaRobots: "index, follow",
        robotsBlocked: false,
        errorMessage: null,
      },
      {
        pageId: 101,
        projectId: 10,
        capturedAt: "2026-06-30T02:00:00.000Z",
        statusCode: 200,
        redirectChain: [],
        finalUrl:
          "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/",
        canonicalUrl:
          "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/",
        metaRobots: "index, follow",
        robotsBlocked: false,
        errorMessage: null,
      },
    ];
    mocks.state.projectGscProperties = [];
    mocks.state.sitemapUrlMembershipEvents = [];
  });

  it("keeps redirect status history scoped to the canonical page detail", async () => {
    const { default: handler } = await import(
      "../[cuid]/pages/[slug].get"
    );

    const result = await handler({ headers: new Headers() });

    expect(result.page).toMatchObject({
      id: "story-cuid",
      url: "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/",
      statusCode: 200,
      finalUrl:
        "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/",
      redirectChain: [],
    });
    expect(result.page.statusHistory).toHaveLength(1);
    expect(result.page.statusHistory[0]).toMatchObject({
      statusCode: 200,
      finalUrl:
        "https://50mm-freunde.de/story/hochzeit-rittergut-positz-jenny-kevin/",
    });
  });
});
