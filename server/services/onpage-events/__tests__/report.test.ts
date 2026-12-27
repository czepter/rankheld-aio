/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CrawlWindow,
  ListMembershipChangesOptions,
  SitemapFetchSinceRow,
} from "#server/repositories/sitemap-event.repo";

const mocks = vi.hoisted(() => ({
  listMembershipChangesForCrawl:
    vi.fn<
      (
        projectId: number,
        sitemapId: string,
        crawl: CrawlWindow,
        previous: CrawlWindow | null,
        limit: number,
        options?: ListMembershipChangesOptions,
      ) => Promise<{ added: string[]; removed: string[] }>
    >(),
}));

vi.mock("#server/db", () => ({ db: {} }));

vi.mock("#server/repositories/sitemap-event.repo", () => ({
  listMembershipChangesForCrawl: mocks.listMembershipChangesForCrawl,
}));

import { readUrlChanges } from "../report";

const HOUR = 3_600_000;
const BASE_MS = Date.parse("2026-11-01T00:00:00.000Z");
const SITEMAP_URL = "https://example.com/sitemap.xml";
const sitemapCuid = (url: string) => `sm:${url}`;

function fetchRow(
  hourOffset: number,
  extra: Partial<SitemapFetchSinceRow> = {},
): SitemapFetchSinceRow {
  return {
    sitemapId: SITEMAP_URL,
    capturedMs: BASE_MS + hourOffset * HOUR,
    fetchStatus: "ok",
    urlCount: 100,
    newUrls: 0,
    removedUrls: 0,
    errorMessage: null,
    ...extra,
  };
}

describe("onpage-events readUrlChanges", () => {
  beforeEach(() => {
    mocks.listMembershipChangesForCrawl.mockReset();
  });

  it("passes includeRemoved: false for add-only crawls and includeAdded: false for remove-only crawls", async () => {
    mocks.listMembershipChangesForCrawl.mockImplementation(
      async (_projectId, _sitemapId, crawl, _prev, _limit, options) => {
        if (crawl.fromMs === BASE_MS + 2 * HOUR) {
          expect(options).toEqual({
            includeAdded: true,
            includeRemoved: false,
          });
          return { added: ["https://example.com/new"], removed: [] };
        }
        if (crawl.fromMs === BASE_MS + 3 * HOUR) {
          expect(options).toEqual({
            includeAdded: false,
            includeRemoved: true,
          });
          return { added: [], removed: ["https://example.com/old"] };
        }
        expect(options).toEqual({ includeAdded: true, includeRemoved: true });
        return {
          added: ["https://example.com/both-new"],
          removed: ["https://example.com/both-old"],
        };
      },
    );

    const rows: SitemapFetchSinceRow[] = [
      fetchRow(1, { urlCount: 100 }),
      fetchRow(2, { urlCount: 101, newUrls: 1, removedUrls: 0 }),
      fetchRow(3, { urlCount: 100, newUrls: 0, removedUrls: 1 }),
      fetchRow(4, { urlCount: 100, newUrls: 0, removedUrls: 0 }),
      fetchRow(5, { urlCount: 101, newUrls: 2, removedUrls: 1 }),
    ];

    const result = await readUrlChanges(42, rows, sitemapCuid);

    // 0/0 crawl at hour 4 produces no repo call; only hours 5, 3, 2 are queried.
    expect(mocks.listMembershipChangesForCrawl).toHaveBeenCalledTimes(3);
    expect(result.map((entry) => entry.source.fetchMs)).toEqual([
      BASE_MS + 5 * HOUR,
      BASE_MS + 3 * HOUR,
      BASE_MS + 2 * HOUR,
    ]);
    expect(result[0]).toMatchObject({
      added: ["https://example.com/both-new"],
      removed: ["https://example.com/both-old"],
    });
    expect(result[1]).toMatchObject({
      added: [],
      removed: ["https://example.com/old"],
    });
    expect(result[2]).toMatchObject({
      added: ["https://example.com/new"],
      removed: [],
    });
  });

  it("executes 0 repo calls for 0/0 crawls", async () => {
    const rows: SitemapFetchSinceRow[] = [
      fetchRow(1, { urlCount: 100 }),
      fetchRow(2, { urlCount: 100, newUrls: 0, removedUrls: 0 }),
      fetchRow(3, { urlCount: 100, newUrls: null, removedUrls: null }),
    ];

    const result = await readUrlChanges(42, rows, sitemapCuid);

    expect(result).toEqual([]);
    expect(mocks.listMembershipChangesForCrawl).not.toHaveBeenCalled();
  });

  it("bounds peak concurrent listMembershipChangesForCrawl calls at <= 3 across 30 crawls", async () => {
    let inFlight = 0;
    let peakInFlight = 0;
    let totalQueriesExecuted = 0;

    mocks.listMembershipChangesForCrawl.mockImplementation(
      async (_projectId, _sitemapId, crawl, _prev, _limit, options) => {
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);

        // Count underlying hypertable queries that listMembershipChangesForCrawl runs.
        const includeAdded = options?.includeAdded ?? true;
        const includeRemoved = options?.includeRemoved ?? true;
        if (includeAdded) totalQueriesExecuted += 1;
        if (includeRemoved) totalQueriesExecuted += 1;

        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;

        return {
          added: includeAdded ? [`https://example.com/p-${crawl.fromMs}`] : [],
          removed: [],
        };
      },
    );

    // Baseline fetch + 30 add-only change crawls (matches EXPANDED_CHANGES = 30).
    const rows: SitemapFetchSinceRow[] = [fetchRow(0, { urlCount: 100 })];
    for (let i = 1; i <= 30; i += 1) {
      rows.push(fetchRow(i, { urlCount: 100 + i, newUrls: 1, removedUrls: 0 }));
    }

    const result = await readUrlChanges(42, rows, sitemapCuid);

    expect(result).toHaveLength(30);
    expect(mocks.listMembershipChangesForCrawl).toHaveBeenCalledTimes(30);
    expect(peakInFlight).toBe(3);
    expect(peakInFlight).toBeLessThanOrEqual(3);

    // Input order (newest fetch first) is preserved despite bounded concurrency.
    expect(result[0]!.source.fetchMs).toBe(BASE_MS + 30 * HOUR);
    expect(result[29]!.source.fetchMs).toBe(BASE_MS + 1 * HOUR);

    // Concrete before/after accounting for 30 add-only crawls:
    // Before: 30 crawls * 2 queries = 60 queries at peak concurrency 30.
    // After:  30 crawls * 1 query   = 30 queries (-50%) at peak concurrency 3 (-90%).
    const beforeQueries = 30 * 2;
    const beforePeakConcurrency = 30;
    expect(totalQueriesExecuted).toBe(30);
    expect((beforeQueries - totalQueriesExecuted) / beforeQueries).toBe(0.5);
    expect((beforePeakConcurrency - peakInFlight) / beforePeakConcurrency).toBe(
      0.9,
    );
  });

  it("accounts for concrete before/after query reduction on 30 mixed crawls", async () => {
    let addedQueries = 0;
    let removedQueries = 0;

    mocks.listMembershipChangesForCrawl.mockImplementation(
      async (_projectId, _sitemapId, _crawl, _prev, _limit, options) => {
        if (options?.includeAdded ?? true) addedQueries += 1;
        if (options?.includeRemoved ?? true) removedQueries += 1;
        return { added: [], removed: [] };
      },
    );

    // Baseline + 15 add-only + 10 remove-only + 5 add+remove = 30 change crawls.
    const rows: SitemapFetchSinceRow[] = [fetchRow(0, { urlCount: 100 })];
    for (let i = 1; i <= 15; i += 1) {
      rows.push(fetchRow(i, { urlCount: 100 + i, newUrls: 2, removedUrls: 0 }));
    }
    for (let i = 16; i <= 25; i += 1) {
      rows.push(fetchRow(i, { urlCount: 100, newUrls: 0, removedUrls: 2 }));
    }
    for (let i = 26; i <= 30; i += 1) {
      rows.push(fetchRow(i, { urlCount: 100, newUrls: 1, removedUrls: 1 }));
    }

    await readUrlChanges(42, rows, sitemapCuid);

    // Before: 60 queries (30 added + 30 removed).
    // After:  20 added + 15 removed = 35 queries (-41.7%).
    expect(addedQueries).toBe(20);
    expect(removedQueries).toBe(15);
    expect(addedQueries + removedQueries).toBe(35);
  });
});
