import { beforeEach, describe, expect, it, vi } from "vitest";

type Column = {
  column: string;
  type?: "date" | "timestamp";
};

const mocks = vi.hoisted(() => {
  const selectResults: unknown[][] = [];
  const mset = vi.fn(async () => "OK");
  const expire = vi.fn(async () => 1);
  const publishProjectEvent = vi.fn(async () => undefined);

  function makeColumn(column: string, type?: "date" | "timestamp") {
    return { column, type };
  }

  function makeTable<T extends Record<string, Column>>(columns: T) {
    return columns;
  }

  const schema = {
    projectSnapshots: makeTable({
      projectId: makeColumn("project_snapshots.project_id"),
      validForDate: makeColumn("project_snapshots.valid_for_date", "date"),
      calculatedAt: makeColumn("project_snapshots.calculated_at", "timestamp"),
      metrics: makeColumn("project_snapshots.metrics"),
      vs30dAgo: makeColumn("project_snapshots.vs_30d_ago"),
    }),
    querySnapshots: makeTable({
      projectId: makeColumn("query_snapshots.project_id"),
      query: makeColumn("query_snapshots.query"),
      validForDate: makeColumn("query_snapshots.valid_for_date", "date"),
      clicks: makeColumn("query_snapshots.clicks"),
    }),
    pageSnapshots: makeTable({
      projectId: makeColumn("page_snapshots.project_id"),
      validForDate: makeColumn("page_snapshots.valid_for_date", "date"),
      clicks: makeColumn("page_snapshots.clicks"),
    }),
    projects: makeTable({
      id: makeColumn("projects.id"),
    }),
  };

  function assertColumnValue(operator: string, left: unknown, value: unknown) {
    if (left === undefined) {
      throw new Error(`${operator} received undefined column`);
    }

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
      where: vi.fn(() => chain),
      orderBy: vi.fn(() => chain),
      limit: vi.fn(() => chain),
      then: vi.fn((resolve, reject) =>
        Promise.resolve(selectResults.shift() ?? []).then(resolve, reject),
      ),
    };

    return chain;
  }

  const db = {
    query: {
      projects: {
        findFirst: vi.fn(async () => ({ id: 17 })),
      },
    },
    select: vi.fn(() => makeSelectChain()),
  };

  return {
    assertColumnValue,
    db,
    expire,
    mset,
    publishProjectEvent,
    schema,
    selectResults,
  };
});

vi.mock("#server/db", () => ({
  db: mocks.db,
}));

vi.mock("#server/db/schema.postgres", () => mocks.schema);

vi.mock("#server/utils/events", () => ({
  publishProjectEvent: mocks.publishProjectEvent,
}));

vi.mock("ioredis", () => ({
  Redis: vi.fn(() => ({
    mset: mocks.mset,
    expire: mocks.expire,
  })),
}));

vi.mock("drizzle-orm", () => ({
  and: vi.fn((...conditions: unknown[]) => ({ operator: "and", conditions })),
  desc: vi.fn((value: unknown) => {
    if (value === undefined) throw new Error("desc received undefined column");
    return { operator: "desc", value };
  }),
  eq: vi.fn((left: unknown, value: unknown) => {
    mocks.assertColumnValue("eq", left, value);
    return { operator: "eq", left, value };
  }),
}));

describe("processCacheWarm", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-05T12:00:00.000Z"));

    mocks.selectResults.length = 0;
    mocks.selectResults.push(
      [
        {
          projectId: 17,
          validForDate: "2026-06-05",
          metrics: { clicks: 10 },
        },
      ],
      [
        {
          projectId: 17,
          query: "rank tracking",
          validForDate: "2026-06-05",
          clicks: 4,
        },
      ],
      [
        {
          projectId: 17,
          pageId: null,
          validForDate: "2026-06-05",
          clicks: 3,
        },
      ],
    );
  });

  it("reads latest snapshot tables using validForDate and caches the results", async () => {
    const { processCacheWarm } = await import("./cache-warm");

    await expect(
      processCacheWarm({ data: { projectId: 17 } }),
    ).resolves.toMatchObject({
      status: "success",
      projectId: 17,
      cacheEntriesCount: 3,
    });

    expect(mocks.mset).toHaveBeenCalledWith(
      "projects:17:snapshots",
      expect.any(String),
      "projects:17:queries",
      expect.any(String),
      "projects:17:pages",
      expect.any(String),
    );
    expect(mocks.expire).toHaveBeenCalledTimes(3);
  });
});
