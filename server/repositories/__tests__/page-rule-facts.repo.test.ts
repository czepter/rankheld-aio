/* eslint-disable import/first -- Vitest hoisted mocks must be declared before importing modules under test. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

type CapturedQuery = { sql: string; params: unknown[] };

const pgDialect = new PgDialect();

const queryState = vi.hoisted(() => ({
  captured: [] as CapturedQuery[],
  rows: [] as unknown[],
}));

vi.mock("#server/db", () => ({
  db: {
    execute: async (query: SQL) => {
      queryState.captured.push(pgDialect.sqlToQuery(query));
      return queryState.rows;
    },
  },
}));

import {
  allRuleFacts,
  listRuleFlaggedUrls,
  listUrlsMatchingRule,
  ruleFacts,
} from "#server/repositories/page.repo";

function normalizeSql(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

const WINDOW = { startDate: "2026-07-01", endDate: "2026-07-28" };

describe("page.repo allRuleFacts & listRuleFlaggedUrls", () => {
  beforeEach(() => {
    queryState.captured.length = 0;
    queryState.rows = [];
  });

  it("keeps single-rule ruleFacts and listUrlsMatchingRule exported for existing callers", () => {
    expect(typeof ruleFacts).toBe("function");
    expect(typeof listUrlsMatchingRule).toBe("function");
  });

  describe("allRuleFacts", () => {
    it("scans gsc_daily_page once via WITH c + base CTE and 3 UNION ALL branches (no CASE ... GROUP BY)", async () => {
      await allRuleFacts(42, [10, 20], WINDOW);

      expect(queryState.captured).toHaveLength(1);
      const compiled = queryState.captured[0]!;
      const sqlText = normalizeSql(compiled.sql);

      // Single windowClicks CTE scanning gsc_daily_page exactly once.
      expect(sqlText.match(/FROM gsc_daily_page/g)).toHaveLength(1);
      expect(sqlText).toContain(
        "WITH c AS (SELECT page_url, SUM(clicks)::float AS clicks FROM gsc_daily_page",
      );
      expect(sqlText).toContain(
        "base AS ( SELECT p.url, p.status_code, p.last_status_check_at, c.clicks,",
      );
      expect(sqlText).toContain(
        "FROM pages p LEFT JOIN c ON c.page_url = p.url WHERE p.project_id = $5 AND (",
      );

      // Must NOT use CASE ... GROUP BY (rules can overlap on the same page).
      expect(sqlText).not.toMatch(/\bCASE\b/i);
      expect(sqlText.match(/\bGROUP BY\b/gi)).toHaveLength(1); // only inside windowClicks CTE

      // Exactly 3 UNION ALL aggregate branches, one per rule kind.
      const branches = sqlText.split("UNION ALL");
      expect(branches).toHaveLength(3);

      // Each branch preserves exact ORDER BY b.clicks DESC NULLS LAST, b.url and COALESCE(b.clicks, 0) for urls.
      expect(branches[0]).toContain("WHERE b.is_http_errors");
      expect(branches[1]).toContain("WHERE b.is_noindex");
      expect(branches[2]).toContain("WHERE b.is_canonical_elsewhere");

      for (const branch of branches) {
        expect(branch).toContain("ORDER BY b.clicks DESC NULLS LAST, b.url");
        expect(branch).toContain("'clicks', COALESCE(b.clicks, 0)");
        expect(branch).toContain(
          `COUNT(*) FILTER (WHERE b.status_code >= 400 AND b.status_code < 500)::int AS "clientErrors"`,
        );
        expect(branch).toContain(
          `COUNT(*) FILTER (WHERE b.status_code >= 500)::int AS "serverErrors"`,
        );
      }

      // Bind parameters: [10, 20, startDate, endDate, projectId, 'http-errors', 'noindex', 'canonical-elsewhere']
      expect(compiled.params).toEqual([
        10,
        20,
        WINDOW.startDate,
        WINDOW.endDate,
        42,
        "http-errors",
        "noindex",
        "canonical-elsewhere",
      ]);
    });

    it("maps multi-rule overlap rows into independent rule buckets without dropping overlapping pages", async () => {
      const overlapUrl = {
        url: "https://example.com/overlap",
        statusCode: 404,
        checkedAt: "2026-07-28T10:00:00.000Z",
        clicks: 25,
      };
      const serverErrUrl = {
        url: "https://example.com/boom",
        statusCode: 500,
        checkedAt: "2026-07-28T09:00:00.000Z",
        clicks: 5,
      };
      const canonicalOnlyUrl = {
        url: "https://example.com/dup",
        statusCode: 200,
        checkedAt: "2026-07-28T08:00:00.000Z",
        clicks: 12,
      };

      // A single page matching 404 + noindex + canonical-elsewhere appears in all 3 UNION ALL branches.
      queryState.rows = [
        {
          kind: "http-errors",
          count: 2,
          clicks: 30,
          clientErrors: 1,
          serverErrors: 1,
          exampleUrl: overlapUrl.url,
          exampleClicks: 25,
          urls: [overlapUrl, serverErrUrl],
        },
        {
          kind: "noindex",
          count: 1,
          clicks: 25,
          clientErrors: 1,
          serverErrors: 0,
          exampleUrl: overlapUrl.url,
          exampleClicks: 25,
          urls: [overlapUrl],
        },
        {
          kind: "canonical-elsewhere",
          count: 2,
          clicks: 37,
          clientErrors: 1,
          serverErrors: 0,
          exampleUrl: overlapUrl.url,
          exampleClicks: 25,
          urls: [overlapUrl, canonicalOnlyUrl],
        },
      ];

      const facts = await allRuleFacts(42, [10], WINDOW);

      expect(facts["http-errors"]).toEqual({
        count: 2,
        clicks: 30,
        clientErrors: 1,
        serverErrors: 1,
        exampleUrl: overlapUrl.url,
        exampleClicks: 25,
        urls: [overlapUrl, serverErrUrl],
      });
      expect(facts.noindex).toEqual({
        count: 1,
        clicks: 25,
        clientErrors: 1,
        serverErrors: 0,
        exampleUrl: overlapUrl.url,
        exampleClicks: 25,
        urls: [overlapUrl],
      });
      expect(facts["canonical-elsewhere"]).toEqual({
        count: 2,
        clicks: 37,
        clientErrors: 1,
        serverErrors: 0,
        exampleUrl: overlapUrl.url,
        exampleClicks: 25,
        urls: [overlapUrl, canonicalOnlyUrl],
      });
    });

    it("preserves clicks: NULL semantics and empty-rule fallback when window is null or propertyIds is empty", async () => {
      queryState.rows = [
        {
          kind: "http-errors",
          count: 1,
          clicks: 0,
          clientErrors: 1,
          serverErrors: 0,
          exampleUrl: "https://example.com/404",
          exampleClicks: 0,
          urls: [
            {
              url: "https://example.com/404",
              statusCode: 404,
              checkedAt: null,
              clicks: null,
            },
          ],
        },
        {
          kind: "noindex",
          count: 0,
          clicks: 0,
          clientErrors: 0,
          serverErrors: 0,
          exampleUrl: null,
          exampleClicks: null,
          urls: [],
        },
        {
          kind: "canonical-elsewhere",
          count: 0,
          clicks: 0,
          clientErrors: 0,
          serverErrors: 0,
          exampleUrl: null,
          exampleClicks: null,
          urls: [],
        },
      ];

      const noWindow = await allRuleFacts(42, [10], null);
      const noProps = await allRuleFacts(42, [], WINDOW);

      expect(queryState.captured).toHaveLength(2);
      for (const compiled of queryState.captured) {
        const sqlText = normalizeSql(compiled.sql);
        expect(sqlText).not.toContain("gsc_daily_page");
        expect(sqlText).toContain(
          "WITH c AS (SELECT NULL::text AS page_url, 0::float AS clicks WHERE false)",
        );
        expect(sqlText).toContain("'clicks', NULL");
        expect(sqlText).not.toContain("'clicks', COALESCE(b.clicks, 0)");
        expect(compiled.params).toEqual([
          42,
          "http-errors",
          "noindex",
          "canonical-elsewhere",
        ]);
      }

      for (const result of [noWindow, noProps]) {
        expect(result["http-errors"]).toEqual({
          count: 1,
          clicks: 0,
          clientErrors: 1,
          serverErrors: 0,
          exampleUrl: "https://example.com/404",
          exampleClicks: 0,
          urls: [
            {
              url: "https://example.com/404",
              statusCode: 404,
              checkedAt: null,
              clicks: null,
            },
          ],
        });
        expect(result.noindex).toEqual({
          count: 0,
          clicks: 0,
          clientErrors: 0,
          serverErrors: 0,
          exampleUrl: null,
          exampleClicks: null,
          urls: [],
        });
        expect(result["canonical-elsewhere"]).toEqual({
          count: 0,
          clicks: 0,
          clientErrors: 0,
          serverErrors: 0,
          exampleUrl: null,
          exampleClicks: null,
          urls: [],
        });
      }
    });
  });

  describe("listRuleFlaggedUrls", () => {
    it("short-circuits without querying when window is null or propertyIds is empty", async () => {
      expect(await listRuleFlaggedUrls(42, [10], null)).toEqual({
        noindex: [],
        canonicalElsewhere: [],
      });
      expect(await listRuleFlaggedUrls(42, [], WINDOW)).toEqual({
        noindex: [],
        canonicalElsewhere: [],
      });
      expect(queryState.captured).toHaveLength(0);
    });

    it("emits a single WITH c scan with INNER JOIN c, c.clicks > 0, and populates overlapping pages in both arrays", async () => {
      queryState.rows = [
        {
          url: "https://example.com/noindex-only",
          isNoindex: true,
          isCanonicalElsewhere: false,
        },
        {
          url: "https://example.com/both",
          isNoindex: true,
          isCanonicalElsewhere: true,
        },
        {
          url: "https://example.com/canonical-only",
          isNoindex: false,
          isCanonicalElsewhere: true,
        },
      ];

      const result = await listRuleFlaggedUrls(42, [10, 20], WINDOW);

      expect(queryState.captured).toHaveLength(1);
      const compiled = queryState.captured[0]!;
      const sqlText = normalizeSql(compiled.sql);

      expect(sqlText.match(/FROM gsc_daily_page/g)).toHaveLength(1);
      expect(sqlText).toContain(
        "WITH c AS (SELECT page_url, SUM(clicks)::float AS clicks FROM gsc_daily_page",
      );
      expect(sqlText).toContain("FROM pages p JOIN c ON c.page_url = p.url");
      expect(sqlText).not.toContain("LEFT JOIN c");
      expect(sqlText).toContain("WHERE p.project_id = $5 AND c.clicks > 0");
      expect(sqlText).toContain('AS "isNoindex"');
      expect(sqlText).toContain('AS "isCanonicalElsewhere"');
      expect(compiled.params).toEqual([
        10,
        20,
        WINDOW.startDate,
        WINDOW.endDate,
        42,
      ]);

      expect(result).toEqual({
        noindex: [
          "https://example.com/noindex-only",
          "https://example.com/both",
        ],
        canonicalElsewhere: [
          "https://example.com/both",
          "https://example.com/canonical-only",
        ],
      });
    });
  });
});
