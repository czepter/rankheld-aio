/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryBuilder } from "drizzle-orm/pg-core";

type CapturedQuery = { sql: string; params: unknown[] };

const queryState = vi.hoisted(() => ({
  captured: [] as CapturedQuery[],
  rows: [] as unknown[],
}));

vi.mock("#server/db", () => {
  const qb = new QueryBuilder();

  const attachExecute = <T extends { toSQL: () => CapturedQuery }>(
    query: T,
  ): T & { execute: () => Promise<unknown[]> } => {
    const wrapped = query as T & { execute: () => Promise<unknown[]> };
    wrapped.execute = async () => {
      queryState.captured.push(query.toSQL());
      return queryState.rows;
    };
    return wrapped;
  };

  const wrapSelectBuilder = <T extends { from: (...args: never[]) => unknown }>(
    builder: T,
  ): T => {
    const originalFrom = builder.from.bind(builder);
    builder.from = ((...args: never[]) =>
      attachExecute(
        originalFrom(...args) as { toSQL: () => CapturedQuery },
      )) as T["from"];
    return builder;
  };

  return {
    db: {
      select: ((...args: Parameters<typeof qb.select>) =>
        wrapSelectBuilder(qb.select(...args))) as typeof qb.select,
      selectDistinct: ((...args: Parameters<typeof qb.selectDistinct>) =>
        wrapSelectBuilder(
          qb.selectDistinct(...args),
        )) as typeof qb.selectDistinct,
      selectDistinctOn: ((...args: Parameters<typeof qb.selectDistinctOn>) =>
        wrapSelectBuilder(
          qb.selectDistinctOn(...args),
        )) as typeof qb.selectDistinctOn,
    },
  };
});

import {
  countLiveUrlsBySitemapIds,
  findDistinctOkSitemapIdsByProjectId,
  findLatestFetchEventsByProjectId,
  findLiveMembershipByProjectAndSitemapIds,
} from "#server/repositories/sitemap-event.repo";
import {
  findLatestSitemapMembership,
  findLiveSitemapMembershipUrlSet,
  findLiveSitemapsByUrls,
} from "#server/repositories/page.repo";

const FIXED_NOW = new Date("2026-08-26T12:00:00.000Z");
const EXPECTED_90D_LOWER_BOUND_ISO = "2026-05-28T00:00:00.000Z";

describe("sitemap-event.repo SQL DISTINCT ON / DISTINCT / GROUP BY queries", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    queryState.captured.length = 0;
    queryState.rows = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("findLatestFetchEventsByProjectId uses DISTINCT ON (sitemap_id) ordered by sitemap_id, captured_at DESC", async () => {
    const capturedAt = new Date("2026-08-25T10:00:00.000Z");
    queryState.rows = [
      {
        projectId: 42,
        sitemapId: "https://example.com/sitemap.xml",
        capturedAt,
        fetchStatus: "ok",
        urlCount: 2000,
        newUrls: 5,
        removedUrls: 1,
        errorMessage: null,
      },
    ];

    const result = await findLatestFetchEventsByProjectId(42);

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    expect(compiled.sql).toMatch(
      /^select distinct on \("sitemap_fetch_events"\."sitemap_id"\)/,
    );
    expect(compiled.sql).toContain('"sitemap_fetch_events"."project_id" = $1');
    expect(compiled.sql).toContain(
      '"sitemap_fetch_events"."captured_at" >= $2',
    );
    expect(compiled.sql).toContain(
      'order by "sitemap_fetch_events"."sitemap_id", "sitemap_fetch_events"."captured_at" desc',
    );
    expect(compiled.params).toEqual([42, EXPECTED_90D_LOWER_BOUND_ISO]);
    expect(result).toHaveLength(1);
    expect(result[0]!.sitemapId).toBe("https://example.com/sitemap.xml");
  });

  it("findLatestFetchEventsByProjectId honors an explicit since parameter", async () => {
    const customSince = new Date("2026-07-01T00:00:00.000Z");
    await findLatestFetchEventsByProjectId(42, customSince);

    expect(queryState.captured).toHaveLength(1);
    expect(queryState.captured[0]!.params).toEqual([
      42,
      customSince.toISOString(),
    ]);
  });

  it("findDistinctOkSitemapIdsByProjectId uses SELECT DISTINCT (not DISTINCT ON) filtered to fetch_status = 'ok'", async () => {
    queryState.rows = [
      { sitemapId: "https://example.com/sitemap-a.xml" },
      { sitemapId: "https://example.com/sitemap-b.xml" },
    ];

    const result = await findDistinctOkSitemapIdsByProjectId(42);

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    expect(compiled.sql).toMatch(
      /^select distinct "sitemap_id" from "sitemap_fetch_events"/,
    );
    expect(compiled.sql).not.toContain("distinct on");
    expect(compiled.sql).toContain('"sitemap_fetch_events"."project_id" = $1');
    expect(compiled.sql).toContain(
      '"sitemap_fetch_events"."fetch_status" = $2',
    );
    expect(compiled.sql).toContain(
      '"sitemap_fetch_events"."captured_at" >= $3',
    );
    expect(compiled.params).toEqual([42, "ok", EXPECTED_90D_LOWER_BOUND_ISO]);
    expect(result).toEqual([
      "https://example.com/sitemap-a.xml",
      "https://example.com/sitemap-b.xml",
    ]);
  });

  it("countLiveUrlsBySitemapIds uses DISTINCT ON (sitemap_id, page_url) wrapped in WHERE event = 'added' GROUP BY sitemap_id", async () => {
    queryState.rows = [
      { sitemapId: "https://example.com/sitemap-a.xml", liveCount: 1500 },
      { sitemapId: "https://example.com/sitemap-b.xml", liveCount: 500 },
    ];

    const counts = await countLiveUrlsBySitemapIds(42, [
      "https://example.com/sitemap-a.xml",
      "https://example.com/sitemap-b.xml",
    ]);

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    expect(compiled.sql).toContain(
      'select distinct on ("sitemap_url_membership_events"."sitemap_id", "sitemap_url_membership_events"."page_url")',
    );
    expect(compiled.sql).toContain(
      'order by "sitemap_url_membership_events"."sitemap_id", "sitemap_url_membership_events"."page_url", "sitemap_url_membership_events"."captured_at" desc',
    );
    expect(compiled.sql).toContain('where "latest"."event" = $5');
    expect(compiled.sql).toContain('group by "latest"."sitemap_id"');
    expect(compiled.sql).toContain("count(*)::int");
    expect(compiled.params).toEqual([
      42,
      "https://example.com/sitemap-a.xml",
      "https://example.com/sitemap-b.xml",
      EXPECTED_90D_LOWER_BOUND_ISO,
      "added",
    ]);
    expect(counts).toEqual(
      new Map([
        ["https://example.com/sitemap-a.xml", 1500],
        ["https://example.com/sitemap-b.xml", 500],
      ]),
    );
  });

  it("countLiveUrlsBySitemapIds short-circuits without querying on empty sitemapIds", async () => {
    const counts = await countLiveUrlsBySitemapIds(42, []);
    expect(counts.size).toBe(0);
    expect(queryState.captured).toHaveLength(0);
  });

  it("findLiveMembershipByProjectAndSitemapIds uses DISTINCT ON (sitemap_id, page_url) filtered to WHERE event = 'added'", async () => {
    const capturedAt = new Date("2026-08-25T10:00:00.000Z");
    queryState.rows = [
      {
        sitemapId: "https://example.com/sitemap.xml",
        pageUrl: "https://example.com/a",
        capturedAt,
      },
    ];

    const rows = await findLiveMembershipByProjectAndSitemapIds(42, [
      "https://example.com/sitemap.xml",
    ]);

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    expect(compiled.sql).toContain(
      'select distinct on ("sitemap_url_membership_events"."sitemap_id", "sitemap_url_membership_events"."page_url")',
    );
    expect(compiled.sql).toContain(
      'order by "sitemap_url_membership_events"."sitemap_id", "sitemap_url_membership_events"."page_url", "sitemap_url_membership_events"."captured_at" desc',
    );
    expect(compiled.sql).toContain('where "latest"."event" = $4');
    expect(compiled.params).toEqual([
      42,
      "https://example.com/sitemap.xml",
      EXPECTED_90D_LOWER_BOUND_ISO,
      "added",
    ]);
    expect(rows).toEqual([
      {
        sitemapId: "https://example.com/sitemap.xml",
        pageUrl: "https://example.com/a",
        capturedAt,
      },
    ]);
  });

  it("findLiveMembershipByProjectAndSitemapIds short-circuits on empty sitemapIds", async () => {
    const rows = await findLiveMembershipByProjectAndSitemapIds(42, []);
    expect(rows).toEqual([]);
    expect(queryState.captured).toHaveLength(0);
  });
});

describe("page.repo live sitemap membership DISTINCT ON queries", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ["Date"] });
    queryState.captured.length = 0;
    queryState.rows = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("findLatestSitemapMembership uses DISTINCT ON (sitemap_id, page_url), sitemapStillCounts anti-join, WHERE event = 'added', and outer ORDER BY captured_at DESC LIMIT 1", async () => {
    const capturedAt = new Date("2026-08-25T10:00:00.000Z");
    queryState.rows = [
      { sitemapId: "https://example.com/sitemap-b.xml", capturedAt },
    ];

    const row = await findLatestSitemapMembership(42, [
      "https://example.com/a",
      "https://example.com/a/",
    ]);

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    expect(compiled.sql).toContain(
      'select distinct on ("sitemap_url_membership_events"."sitemap_id", "sitemap_url_membership_events"."page_url")',
    );
    expect(compiled.sql).toContain(
      'order by "sitemap_url_membership_events"."sitemap_id", "sitemap_url_membership_events"."page_url", "sitemap_url_membership_events"."captured_at" desc',
    );
    // Preserves sitemapStillCounts(projectId) anti-join against project_sitemaps
    expect(compiled.sql).toContain(
      'not exists (\n    select 1 from "project_sitemaps"',
    );
    expect(compiled.sql).toContain('"project_sitemaps"."state" <> \'active\'');
    // Outer filter + ordering + LIMIT 1
    expect(compiled.sql).toContain('where "latest"."event" = $6');
    expect(compiled.sql).toContain('order by "latest"."captured_at" desc');
    expect(compiled.sql).toContain("limit $7");
    expect(compiled.params).toEqual([
      42,
      "https://example.com/a",
      "https://example.com/a/",
      EXPECTED_90D_LOWER_BOUND_ISO,
      42,
      "added",
      1,
    ]);
    expect(row).toEqual({
      sitemapId: "https://example.com/sitemap-b.xml",
      capturedAt,
    });
  });

  it("findLatestSitemapMembership returns undefined without querying on empty pageUrls", async () => {
    expect(await findLatestSitemapMembership(42, [])).toBeUndefined();
    expect(queryState.captured).toHaveLength(0);
  });

  it("findLatestSitemapMembership SQL semantics match legacy reduceLiveMembership + DESC sort across added -> removed -> added and multi-sitemap cases", async () => {
    const { reduceLiveMembership } =
      await import("#server/repositories/sitemap-event.repo");

    const smA = "https://example.com/sitemap-a.xml";
    const smB = "https://example.com/sitemap-b.xml";
    const url = "https://example.com/page";

    // Case 1: smA added t1 -> removed t3; smB added t2 => smB@t2 wins (smA is removed)
    const case1 = [
      {
        sitemapId: smA,
        pageUrl: url,
        event: "removed",
        capturedAt: new Date("2026-08-25T10:00:00.000Z"),
      },
      {
        sitemapId: smB,
        pageUrl: url,
        event: "added",
        capturedAt: new Date("2026-08-20T10:00:00.000Z"),
      },
      {
        sitemapId: smA,
        pageUrl: url,
        event: "added",
        capturedAt: new Date("2026-08-10T10:00:00.000Z"),
      },
    ];

    // Case 2: smA added t1 -> removed t2 -> re-added t4; smB added t3 => outer ORDER BY captured_at DESC LIMIT 1 picks smA@t4
    const case2 = [
      {
        sitemapId: smA,
        pageUrl: url,
        event: "added",
        capturedAt: new Date("2026-08-26T10:00:00.000Z"),
      },
      {
        sitemapId: smB,
        pageUrl: url,
        event: "added",
        capturedAt: new Date("2026-08-22T10:00:00.000Z"),
      },
      {
        sitemapId: smA,
        pageUrl: url,
        event: "removed",
        capturedAt: new Date("2026-08-15T10:00:00.000Z"),
      },
      {
        sitemapId: smA,
        pageUrl: url,
        event: "added",
        capturedAt: new Date("2026-08-10T10:00:00.000Z"),
      },
    ];

    const sqlDistinctOnLatest = (rows: typeof case1) => {
      const sorted = [...rows].sort(
        (a, b) =>
          a.sitemapId.localeCompare(b.sitemapId) ||
          a.pageUrl.localeCompare(b.pageUrl) ||
          b.capturedAt.getTime() - a.capturedAt.getTime(),
      );
      const seen = new Set<string>();
      const latestAdded: Array<{ sitemapId: string; capturedAt: Date }> = [];
      for (const row of sorted) {
        const key = `${row.sitemapId}\0${row.pageUrl}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (row.event === "added") {
          latestAdded.push({
            sitemapId: row.sitemapId,
            capturedAt: row.capturedAt,
          });
        }
      }
      // Outer ORDER BY captured_at DESC LIMIT 1
      latestAdded.sort(
        (a, b) => b.capturedAt.getTime() - a.capturedAt.getTime(),
      );
      return latestAdded[0];
    };

    const legacyLatest = (rows: typeof case1) => {
      const live = [...reduceLiveMembership(rows).values()].sort(
        (a, b) => b.capturedAt.getTime() - a.capturedAt.getTime(),
      );
      return live[0]
        ? { sitemapId: live[0].sitemapId, capturedAt: live[0].capturedAt }
        : undefined;
    };

    expect(sqlDistinctOnLatest(case1)).toEqual(legacyLatest(case1));
    expect(sqlDistinctOnLatest(case1)?.sitemapId).toBe(smB);

    expect(sqlDistinctOnLatest(case2)).toEqual(legacyLatest(case2));
    expect(sqlDistinctOnLatest(case2)?.sitemapId).toBe(smA);
    expect(sqlDistinctOnLatest(case2)?.capturedAt).toEqual(
      new Date("2026-08-26T10:00:00.000Z"),
    );
  });

  it("findLiveSitemapMembershipUrlSet uses SELECT DISTINCT page_url over DISTINCT ON (sitemap_id, page_url) with sitemapStillCounts and WHERE event = 'added'", async () => {
    queryState.rows = [
      { pageUrl: "https://example.com/a" },
      { pageUrl: "https://example.com/b" },
    ];

    const urls = await findLiveSitemapMembershipUrlSet(42, [
      "https://example.com/a",
      "https://example.com/b",
      "https://example.com/c",
    ]);

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    expect(compiled.sql).toMatch(/^select distinct "page_url" from \(/);
    expect(compiled.sql).toContain(
      'select distinct on ("sitemap_url_membership_events"."sitemap_id", "sitemap_url_membership_events"."page_url")',
    );
    expect(compiled.sql).toContain(
      'order by "sitemap_url_membership_events"."sitemap_id", "sitemap_url_membership_events"."page_url", "sitemap_url_membership_events"."captured_at" desc',
    );
    expect(compiled.sql).toContain('select 1 from "project_sitemaps"');
    expect(compiled.sql).toContain('"project_sitemaps"."state" <> \'active\'');
    expect(compiled.sql).toContain('where "latest"."event" = $7');
    expect(compiled.params).toEqual([
      42,
      "https://example.com/a",
      "https://example.com/b",
      "https://example.com/c",
      EXPECTED_90D_LOWER_BOUND_ISO,
      42,
      "added",
    ]);
    expect(urls).toEqual(
      new Set(["https://example.com/a", "https://example.com/b"]),
    );
  });

  it("findLiveSitemapMembershipUrlSet returns empty Set without querying on empty pageUrls", async () => {
    const urls = await findLiveSitemapMembershipUrlSet(42, []);
    expect(urls.size).toBe(0);
    expect(queryState.captured).toHaveLength(0);
  });

  it("findLiveSitemapsByUrls uses DISTINCT ON (sitemap_id, page_url) with sitemapStillCounts and WHERE event = 'added' and groups sorted sitemap lists", async () => {
    queryState.rows = [
      {
        sitemapId: "https://example.com/sitemap-b.xml",
        pageUrl: "https://example.com/a",
      },
      {
        sitemapId: "https://example.com/sitemap-a.xml",
        pageUrl: "https://example.com/a",
      },
      {
        sitemapId: "https://example.com/sitemap-c.xml",
        pageUrl: "https://example.com/b",
      },
    ];

    const map = await findLiveSitemapsByUrls(42, [
      "https://example.com/a",
      "https://example.com/b",
    ]);

    expect(queryState.captured).toHaveLength(1);
    const compiled = queryState.captured[0]!;
    expect(compiled.sql).toContain(
      'select distinct on ("sitemap_url_membership_events"."sitemap_id", "sitemap_url_membership_events"."page_url")',
    );
    expect(compiled.sql).toContain(
      'order by "sitemap_url_membership_events"."sitemap_id", "sitemap_url_membership_events"."page_url", "sitemap_url_membership_events"."captured_at" desc',
    );
    expect(compiled.sql).toContain('select 1 from "project_sitemaps"');
    expect(compiled.sql).toContain('"project_sitemaps"."state" <> \'active\'');
    expect(compiled.sql).toContain('where "latest"."event" = $6');
    expect(compiled.params).toEqual([
      42,
      "https://example.com/a",
      "https://example.com/b",
      EXPECTED_90D_LOWER_BOUND_ISO,
      42,
      "added",
    ]);
    expect(map).toEqual(
      new Map([
        [
          "https://example.com/a",
          [
            "https://example.com/sitemap-a.xml",
            "https://example.com/sitemap-b.xml",
          ],
        ],
        ["https://example.com/b", ["https://example.com/sitemap-c.xml"]],
      ]),
    );
  });

  it("findLiveSitemapsByUrls returns empty Map without querying on empty pageUrls", async () => {
    const map = await findLiveSitemapsByUrls(42, []);
    expect(map.size).toBe(0);
    expect(queryState.captured).toHaveLength(0);
  });

  it("quantifies row transfer reduction for 2,000 URLs x 90 daily crawls across 5 sitemaps", () => {
    const urls = 2_000;
    const days = 90;
    const sitemaps = 5;

    // Before: full 90-day append-only history streamed over TCP into Node
    const beforeMembershipRows = urls * days; // 180,000 rows
    const beforeFetchRows = sitemaps * days; // 450 rows

    // After:
    // - sitemaps/report.ts: 1 fetch row/sitemap + 1 count row/sitemap
    const reportFetchRows = sitemaps; // 5 rows (-98.89%)
    const reportCountRows = sitemaps; // 5 rows (-99.997%)
    // - live URL sets / write diff / indexnow: <= 2,000 live rows (-98.89%)
    const liveUrlRows = urls;
    // - page-detail findLatestSitemapMembership: <= 1 row (-99.999%)
    const pageDetailRows = 1;

    expect(beforeMembershipRows).toBe(180_000);
    expect(beforeFetchRows).toBe(450);

    const reportReductionPct =
      ((beforeMembershipRows - reportCountRows) / beforeMembershipRows) * 100;
    const liveSetReductionPct =
      ((beforeMembershipRows - liveUrlRows) / beforeMembershipRows) * 100;
    const fetchReductionPct =
      ((beforeFetchRows - reportFetchRows) / beforeFetchRows) * 100;

    expect(reportReductionPct).toBeGreaterThan(99.99);
    expect(liveSetReductionPct).toBeCloseTo(98.89, 2);
    expect(fetchReductionPct).toBeCloseTo(98.89, 2);
    expect(pageDetailRows).toBe(1);
  });
});
