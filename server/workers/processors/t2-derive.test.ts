import { beforeEach, describe, expect, it, vi } from "vitest";

type Column = {
  column: string;
  type?: "date" | "timestamp";
};

const mocks = vi.hoisted(() => {
  const selectResults: unknown[][] = [];
  const snapshotDateValues: unknown[] = [];

  function makeColumn(column: string, type?: "date" | "timestamp") {
    return { column, type };
  }

  function makeTable<T extends Record<string, Column>>(columns: T) {
    return columns;
  }

  const schema = {
    gscDaily: makeTable({
      projectGscPropertyId: makeColumn("gsc_daily.project_gsc_property_id"),
      date: makeColumn("gsc_daily.date", "date"),
      clicks: makeColumn("gsc_daily.clicks"),
      impressions: makeColumn("gsc_daily.impressions"),
      ctr: makeColumn("gsc_daily.ctr"),
      position: makeColumn("gsc_daily.position"),
    }),
    gscDailyQuery: makeTable({
      projectGscPropertyId: makeColumn(
        "gsc_daily_query.project_gsc_property_id",
      ),
      date: makeColumn("gsc_daily_query.date", "date"),
      query: makeColumn("gsc_daily_query.query"),
      clicks: makeColumn("gsc_daily_query.clicks"),
      impressions: makeColumn("gsc_daily_query.impressions"),
      ctr: makeColumn("gsc_daily_query.ctr"),
      position: makeColumn("gsc_daily_query.position"),
    }),
    gscDailyPage: makeTable({
      projectGscPropertyId: makeColumn(
        "gsc_daily_page.project_gsc_property_id",
      ),
      date: makeColumn("gsc_daily_page.date", "date"),
      pageUrl: makeColumn("gsc_daily_page.page_url"),
      clicks: makeColumn("gsc_daily_page.clicks"),
      impressions: makeColumn("gsc_daily_page.impressions"),
      ctr: makeColumn("gsc_daily_page.ctr"),
      position: makeColumn("gsc_daily_page.position"),
    }),
    unassignedKeywordDaily: makeTable({
      projectId: makeColumn("unassigned_keyword_daily.project_id"),
      projectGscPropertyId: makeColumn(
        "unassigned_keyword_daily.project_gsc_property_id",
      ),
      date: makeColumn("unassigned_keyword_daily.date", "date"),
      country: makeColumn("unassigned_keyword_daily.country"),
      clicks: makeColumn("unassigned_keyword_daily.clicks"),
      impressions: makeColumn("unassigned_keyword_daily.impressions"),
    }),
    cwvRuns: makeTable({
      projectId: makeColumn("cwv_runs.project_id"),
      capturedAt: makeColumn("cwv_runs.captured_at", "timestamp"),
      lcp: makeColumn("cwv_runs.lcp"),
      fid: makeColumn("cwv_runs.fid"),
      cls: makeColumn("cwv_runs.cls"),
      inp: makeColumn("cwv_runs.inp"),
      performanceScore: makeColumn("cwv_runs.performance_score"),
    }),
    // Reached transitively: ownership.ts imports #server/utils/auth, which
    // now resolves its two database hooks through user.repo.ts (spec 5.1).
    // A mock missing an export the module really has fails at module
    // resolution, not with a useful assertion.
    user: makeTable({
      id: makeColumn("user.id"),
      name: makeColumn("user.name"),
      email: makeColumn("user.email"),
      emailVerified: makeColumn("user.email_verified"),
      role: makeColumn("user.role"),
      bannedAt: makeColumn("user.banned_at", "timestamp"),
      createdAt: makeColumn("user.created_at", "timestamp"),
    }),
    session: makeTable({ id: makeColumn("session.id") }),
    account: makeTable({ id: makeColumn("account.id") }),
    verification: makeTable({ id: makeColumn("verification.id") }),
    projectSnapshots: makeTable({
      projectId: makeColumn("project_snapshots.project_id"),
      validForDate: makeColumn("project_snapshots.valid_for_date", "date"),
    }),
    querySnapshots: makeTable({
      projectId: makeColumn("query_snapshots.project_id"),
      validForDate: makeColumn("query_snapshots.valid_for_date", "date"),
    }),
    pageSnapshots: makeTable({
      projectId: makeColumn("page_snapshots.project_id"),
      validForDate: makeColumn("page_snapshots.valid_for_date", "date"),
    }),
    queryVolatilities: makeTable({
      projectId: makeColumn("query_volatilities.project_id"),
      validForDate: makeColumn("query_volatilities.valid_for_date", "date"),
    }),
    projects: makeTable({
      id: makeColumn("projects.id"),
    }),
    projectGscProperties: makeTable({
      id: makeColumn("project_gsc_properties.id"),
      projectId: makeColumn("project_gsc_properties.project_id"),
    }),
  };

  function assertDateColumnValue(
    operator: string,
    left: unknown,
    value: unknown,
  ) {
    if (
      typeof left === "object" &&
      left !== null &&
      "type" in left &&
      left.type === "date" &&
      value instanceof Date
    ) {
      throw new Error(
        `${operator} received Date for ${(left as Column).column}`,
      );
    }
  }

  function makeSelectChain() {
    const chain: Record<string, unknown> = {
      from: vi.fn(() => chain),
      innerJoin: vi.fn(() => chain),
      leftJoin: vi.fn(() => chain),
      where: vi.fn(() => chain),
      groupBy: vi.fn(() => chain),
      orderBy: vi.fn(() => chain),
      limit: vi.fn(() => chain),
      execute: vi.fn(async () => selectResults.shift() ?? []),
      then: vi.fn((resolve, reject) =>
        Promise.resolve(selectResults.shift() ?? []).then(resolve, reject),
      ),
    };

    return chain;
  }

  function makeDeleteChain() {
    return {
      where: vi.fn(async () => undefined),
    };
  }

  function makeInsertChain() {
    const chain = {
      values: vi.fn((value: { validForDate?: unknown }) => {
        if (value.validForDate !== undefined) {
          snapshotDateValues.push(value.validForDate);
          if (value.validForDate instanceof Date) {
            throw new Error("insert received Date for validForDate");
          }
        }
        return chain;
      }),
      returning: vi.fn(async () => [{ projectId: 17 }]),
      then: vi.fn((resolve, reject) =>
        Promise.resolve(undefined).then(resolve, reject),
      ),
    };

    return chain;
  }

  const db = {
    query: {
      projects: {
        findFirst: vi.fn(async () => ({ id: 17 })),
      },
      projectGscProperties: {
        findMany: vi.fn(async () => []),
      },
    },
    select: vi.fn(() => makeSelectChain()),
    delete: vi.fn(() => makeDeleteChain()),
    insert: vi.fn(() => makeInsertChain()),
  };

  const publishProjectEvent = vi.fn(async () => undefined);
  const cacheWarmAdd = vi.fn(async () => undefined);

  return {
    cacheWarmAdd,
    db,
    publishProjectEvent,
    schema,
    selectResults,
    snapshotDateValues,
    assertDateColumnValue,
  };
});

vi.mock("#server/db", () => ({
  db: mocks.db,
  // #server/db re-exports `schema` alongside `db`, and a repository reached
  // through this processor now imports it from there rather than from
  // schema.postgres directly. A mock that omits an export the module really
  // has fails at resolution time, not with a useful assertion.
  schema: mocks.schema,
}));

vi.mock("#server/db/schema.postgres", () => mocks.schema);

vi.mock("#server/services/events/project-events", () => ({
  publishProjectEvent: mocks.publishProjectEvent,
}));

vi.mock("../queues", () => ({
  queues: {
    cacheWarm: {
      add: mocks.cacheWarmAdd,
    },
  },
}));

vi.mock("drizzle-orm", () => {
  const sqlTag = (strings: TemplateStringsArray, ...values: unknown[]) => {
    if (values.some((value) => Array.isArray(value))) {
      throw new Error("raw SQL received array parameter");
    }

    return {
      strings,
      values,
      mapWith: vi.fn(function mapWith() {
        return this;
      }),
    };
  };

  return {
    and: vi.fn((...conditions: unknown[]) => ({ operator: "and", conditions })),
    desc: vi.fn((value: unknown) => ({ operator: "desc", value })),
    eq: vi.fn((left: unknown, value: unknown) => {
      mocks.assertDateColumnValue("eq", left, value);
      return { operator: "eq", left, value };
    }),
    gte: vi.fn((left: unknown, value: unknown) => {
      mocks.assertDateColumnValue("gte", left, value);
      return { operator: "gte", left, value };
    }),
    lte: vi.fn((left: unknown, value: unknown) => {
      mocks.assertDateColumnValue("lte", left, value);
      return { operator: "lte", left, value };
    }),
    // `lt` joined the imports when the prior comparison window's upper bound
    // was made exclusive, so the two windows stop sharing a boundary day. It
    // gets the same driver-safe value assertion as its siblings — that is what
    // this suite exists to check.
    lt: vi.fn((left: unknown, value: unknown) => {
      mocks.assertDateColumnValue("lt", left, value);
      return { operator: "lt", left, value };
    }),
    inArray: vi.fn((left: unknown, values: unknown[]) => {
      expect(values.every((value) => typeof value === "number")).toBe(true);
      return { operator: "inArray", left, values };
    }),
    sql: sqlTag,
  };
});

describe("processT2Derive", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-05T12:00:00.000Z"));

    mocks.selectResults.length = 0;
    mocks.snapshotDateValues.length = 0;
    mocks.selectResults.push(
      // Project lookup: sub-project 5 moved this off `db.query.projects.findFirst`
      // onto `findProjectByIdAsSystem` (server/services/projects/ownership.ts),
      // which resolves the project via a plain `db.select(...).limit(1)` so the
      // eslint rule restricting `project-unsafe.repo` to that one call site stays
      // enforceable. That is one more `db.select()` in the sequence than before
      // this refactor; `db.query.projects.findFirst` above is no longer read by
      // the processor but is left in place as harmless unused mock surface.
      [{ id: 17 }],
      [
        {
          totalClicks: 10,
          totalImpressions: 100,
          avgCtr: 0.1,
          avgPosition: 3,
          dayCount: 1,
        },
      ],
      [{}],
      [{ totalClicks: 5, avgCtr: 0.05, avgPerformanceScore: undefined }],
      [{ id: 92 }],
      [
        {
          query: "rank tracking",
          clicks: 2,
          impressions: 20,
          ctr: 0.1,
          position: 4,
        },
      ],
      [{ clicks: 1, impressions: 10 }],
      [{ id: 92 }],
      [],
      [{ id: 92 }],
      [
        { position: 4, date: "2026-06-04" },
        { position: 3, date: "2026-06-05" },
      ],
      [{ id: 92 }],
      [{ clicks: 2 }],
      [{ clicks: 1 }],
    );
  });

  it("binds Postgres date columns and property filters with driver-safe values", async () => {
    const { processT2Derive } = await import("./t2-derive");

    await expect(
      processT2Derive({ data: { projectId: 17 } }),
    ).resolves.toMatchObject({
      status: "success",
      projectId: 17,
    });

    expect(mocks.snapshotDateValues).toEqual([
      "2026-06-05",
      "2026-06-05",
      "2026-06-05",
      "2026-06-05",
      "2026-06-05",
    ]);
  });
});
