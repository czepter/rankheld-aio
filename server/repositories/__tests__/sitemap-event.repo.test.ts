/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing the module under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect, QueryBuilder } from "drizzle-orm/pg-core";

type CapturedQuery = {
  kind: "select" | "execute";
  sql: string;
  params: unknown[];
};

const queryState = vi.hoisted(() => ({
  captured: [] as CapturedQuery[],
  selectRows: [] as Array<{ pageUrl: string }>,
  executeRows: [] as Array<{ page_url: string }>,
}));

vi.mock("#server/db", () => {
  const qb = new QueryBuilder();
  const dialect = new PgDialect();

  const attachExecute = <
    T extends { toSQL: () => { sql: string; params: unknown[] } },
  >(
    query: T,
  ): T & { execute: () => Promise<Array<{ pageUrl: string }>> } => {
    const wrapped = query as T & {
      execute: () => Promise<Array<{ pageUrl: string }>>;
    };
    wrapped.execute = async () => {
      const compiled = query.toSQL();
      queryState.captured.push({ kind: "select", ...compiled });
      return queryState.selectRows;
    };
    return wrapped;
  };

  const wrapSelectBuilder = <T extends { from: (...args: never[]) => unknown }>(
    builder: T,
  ): T => {
    const originalFrom = builder.from.bind(builder);
    builder.from = ((...args: never[]) =>
      attachExecute(
        originalFrom(...args) as {
          toSQL: () => { sql: string; params: unknown[] };
        },
      )) as T["from"];
    return builder;
  };

  return {
    db: {
      select: ((...args: Parameters<typeof qb.select>) =>
        wrapSelectBuilder(qb.select(...args))) as typeof qb.select,
      execute: async (query: SQL) => {
        const compiled = dialect.sqlToQuery(query);
        queryState.captured.push({ kind: "execute", ...compiled });
        return queryState.executeRows;
      },
    },
  };
});

import {
  listMembershipChangesForCrawl,
  type CrawlWindow,
} from "#server/repositories/sitemap-event.repo";

const CRAWL_WINDOW_MS = 15 * 60_000;
const SITEMAP_ID = "https://example.com/sitemap.xml";
const CRAWL_START = Date.parse("2026-11-29T06:00:00.000Z");
const PREV_START = Date.parse("2026-11-28T06:00:00.000Z");

const crawlWindow: CrawlWindow = {
  fromMs: CRAWL_START,
  toMs: CRAWL_START + CRAWL_WINDOW_MS,
};

const previousWindow: CrawlWindow = {
  fromMs: PREV_START,
  toMs: PREV_START + CRAWL_WINDOW_MS,
};

describe("sitemap-event.repo listMembershipChangesForCrawl", () => {
  beforeEach(() => {
    queryState.captured.length = 0;
    queryState.selectRows = [];
    queryState.executeRows = [];
  });

  it("executes only the added query when includeRemoved is false (1 -> 0 removed queries)", async () => {
    queryState.executeRows = [
      { page_url: "https://example.com/new-a" },
      { page_url: "https://example.com/new-b" },
    ];
    queryState.selectRows = [{ pageUrl: "https://example.com/should-not-run" }];

    const result = await listMembershipChangesForCrawl(
      42,
      SITEMAP_ID,
      crawlWindow,
      previousWindow,
      25,
      { includeAdded: true, includeRemoved: false },
    );

    expect(result).toEqual({
      added: ["https://example.com/new-a", "https://example.com/new-b"],
      removed: [],
    });
    expect(queryState.captured).toHaveLength(1);
    expect(queryState.captured[0]!.kind).toBe("execute");
    expect(queryState.captured[0]!.sql).toContain("m.event = 'added'");
    expect(queryState.captured[0]!.sql).toContain("not exists");
    expect(queryState.captured[0]!.sql).not.toMatch(/cross join lateral/i);
    expect(queryState.captured[0]!.params).toContain(
      new Date(crawlWindow.fromMs).toISOString(),
    );
    expect(queryState.captured[0]!.params).toContain(
      new Date(crawlWindow.toMs).toISOString(),
    );
  });

  it("executes only the removed query when includeAdded is false (1 -> 0 added queries)", async () => {
    queryState.selectRows = [
      { pageUrl: "https://example.com/old-a" },
      { pageUrl: "https://example.com/old-b" },
    ];
    queryState.executeRows = [
      { page_url: "https://example.com/should-not-run" },
    ];

    const result = await listMembershipChangesForCrawl(
      42,
      SITEMAP_ID,
      crawlWindow,
      previousWindow,
      25,
      { includeAdded: false, includeRemoved: true },
    );

    expect(result).toEqual({
      added: [],
      removed: ["https://example.com/old-a", "https://example.com/old-b"],
    });
    expect(queryState.captured).toHaveLength(1);
    expect(queryState.captured[0]!.kind).toBe("select");
    expect(queryState.captured[0]!.sql).toContain(
      '"sitemap_url_membership_events"."event" = $3',
    );
    expect(queryState.captured[0]!.params).toEqual([
      42,
      SITEMAP_ID,
      "removed",
      new Date(crawlWindow.fromMs).toISOString(),
      new Date(crawlWindow.toMs).toISOString(),
      25,
    ]);
  });

  it("executes 0 queries when both includeAdded and includeRemoved are false", async () => {
    queryState.selectRows = [{ pageUrl: "https://example.com/old-a" }];
    queryState.executeRows = [{ page_url: "https://example.com/new-a" }];

    const result = await listMembershipChangesForCrawl(
      42,
      SITEMAP_ID,
      crawlWindow,
      previousWindow,
      25,
      { includeAdded: false, includeRemoved: false },
    );

    expect(result).toEqual({ added: [], removed: [] });
    expect(queryState.captured).toHaveLength(0);
  });

  it("executes both queries and returns identical results for add+remove crawls and default options", async () => {
    queryState.selectRows = [{ pageUrl: "https://example.com/old-a" }];
    queryState.executeRows = [{ page_url: "https://example.com/new-a" }];

    const explicitBoth = await listMembershipChangesForCrawl(
      42,
      SITEMAP_ID,
      crawlWindow,
      previousWindow,
      25,
      { includeAdded: true, includeRemoved: true },
    );
    const explicitQueries = [...queryState.captured];

    queryState.captured.length = 0;

    const defaultBoth = await listMembershipChangesForCrawl(
      42,
      SITEMAP_ID,
      crawlWindow,
      previousWindow,
      25,
    );

    expect(explicitBoth).toEqual({
      added: ["https://example.com/new-a"],
      removed: ["https://example.com/old-a"],
    });
    expect(defaultBoth).toEqual(explicitBoth);
    expect(explicitQueries.map((q) => q.kind)).toEqual(["select", "execute"]);
    expect(queryState.captured.map((q) => q.kind)).toEqual([
      "select",
      "execute",
    ]);
  });
});
