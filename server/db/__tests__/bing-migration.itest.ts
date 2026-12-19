import { eq, sql } from "drizzle-orm";
import { beforeEach, expect, it } from "vitest";

import { db } from "#server/db";
import { projectBingSites, projects, pages } from "#server/db/schema.postgres";
import * as bingCrawlIssueRepo from "#server/repositories/bing-crawl-issue.repo";
import * as bingPageWeeklyRepo from "#server/repositories/bing-page-weekly.repo";
import * as bingQueryWeeklyRepo from "#server/repositories/bing-query-weekly.repo";
import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import * as bingTrafficRepo from "#server/repositories/bing-traffic-daily.repo";
import {
  makeBingConnection,
  makeBingSite,
  makePage,
  makeProject,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";

const HYPERTABLES = [
  "bing_traffic_daily",
  "bing_query_weekly",
  "bing_page_weekly",
  "bing_crawl_daily",
  "bing_crawl_issue_daily",
  "bing_link_counts_daily",
];

const PLAIN_TABLES = [
  "bing_connections",
  "project_bing_sites",
  "bing_sync_runs",
  "bing_url_submissions",
];

describeIntegration("migration 0102: Bing Webmaster", () => {
  beforeEach(() => withCleanDb(async () => {}));

  it("creates the plain tables", async () => {
    const rows = await db.execute<{ table_name: string }>(sql`
      select table_name from information_schema.tables
      where table_schema = 'public' and table_name in (${sql.join(
        PLAIN_TABLES.map((n) => sql`${n}`),
        sql`, `,
      )})`);
    expect(rows.map((row) => row.table_name).sort()).toEqual(
      [...PLAIN_TABLES].sort(),
    );
  });

  it("makes every historized table a compressed hypertable", async () => {
    const rows = await db.execute<{
      hypertable_name: string;
      compression_enabled: boolean;
    }>(sql`
      select hypertable_name, compression_enabled
      from timescaledb_information.hypertables
      where hypertable_name in (${sql.join(
        HYPERTABLES.map((n) => sql`${n}`),
        sql`, `,
      )})`);
    expect(rows.map((row) => row.hypertable_name).sort()).toEqual(
      [...HYPERTABLES].sort(),
    );
    for (const row of rows) expect(row.compression_enabled).toBe(true);
  });

  it("has a unique index on each hypertable's natural key", async () => {
    const rows = await db.execute<{ indexname: string }>(sql`
      select indexname from pg_indexes
      where schemaname = 'public' and indexname in (${sql.join(
        HYPERTABLES.map((name) => sql`${`${name}_unique`}`),
        sql`, `,
      )})`);
    expect(rows).toHaveLength(HYPERTABLES.length);
  });

  it("adds no Bing column to pages", async () => {
    const rows = await db.execute<{ column_name: string }>(sql`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'pages'
        and column_name like 'bing%'`);
    expect(rows).toHaveLength(0);
  });

  it("allows one Bing site per project", async () => {
    const { id: userId } = await makeUser();
    const project = await makeProject({
      userId,
      rootUrl: "https://example.com",
    });
    await makeBingSite({ projectId: project.id });
    await expect(makeBingSite({ projectId: project.id })).rejects.toThrow();
  });

  it("upserts weekly rows idempotently and keeps the newest numbers", async () => {
    const { id: userId } = await makeUser();
    const project = await makeProject({
      userId,
      rootUrl: "https://example.com",
    });
    const site = await makeBingSite({ projectId: project.id });
    const row = {
      projectBingSiteId: site.id,
      periodDate: "2026-12-05",
      query: "rank tracker",
      clicks: 2,
      impressions: 20,
      avgClickPosition: 3,
      avgImpressionPosition: 5,
    };
    await bingQueryWeeklyRepo.upsertRows([row]);
    await bingQueryWeeklyRepo.upsertRows([{ ...row, clicks: 4 }]);

    const { rows, total } = await bingQueryWeeklyRepo.listAggregated(site.id, {
      from: "2026-11-01",
      to: "2026-12-31",
      limit: 10,
      offset: 0,
    });
    expect(total).toBe(1);
    expect(rows[0]).toMatchObject({
      query: "rank tracker",
      clicks: 4,
      impressions: 20,
      impressionPosition: 5,
      clickPosition: 3,
    });
  });

  it("weights positions and ignores zero-click rows for the click position", async () => {
    const { id: userId } = await makeUser();
    const project = await makeProject({
      userId,
      rootUrl: "https://example.com",
    });
    const site = await makeBingSite({ projectId: project.id });
    const base = { projectBingSiteId: site.id, query: "seo" };
    await bingQueryWeeklyRepo.upsertRows([
      {
        ...base,
        periodDate: "2026-11-21",
        clicks: 1,
        impressions: 10,
        avgClickPosition: 2,
        avgImpressionPosition: 4,
      },
      {
        ...base,
        periodDate: "2026-11-28",
        clicks: 0,
        impressions: 30,
        avgClickPosition: 0,
        avgImpressionPosition: 8,
      },
    ]);
    const { rows } = await bingQueryWeeklyRepo.listAggregated(site.id, {
      from: "2026-11-01",
      to: "2026-12-31",
      limit: 10,
      offset: 0,
    });
    expect(rows[0]!.clickPosition).toBe(2);
    expect(rows[0]!.impressionPosition).toBeCloseTo((10 * 4 + 30 * 8) / 40, 5);
  });

  it("links weekly page rows to pages, ignoring a trailing slash", async () => {
    const { id: userId } = await makeUser();
    const project = await makeProject({
      userId,
      rootUrl: "https://example.com",
    });
    const site = await makeBingSite({ projectId: project.id });
    const page = await makePage({
      projectId: project.id,
      url: "https://example.com/preise",
    });
    await bingPageWeeklyRepo.upsertRows([
      {
        projectBingSiteId: site.id,
        periodDate: "2026-12-05",
        pageUrl: "https://example.com/preise/",
        clicks: 1,
        impressions: 3,
      },
    ]);
    await bingPageWeeklyRepo.linkPageIds(site.id);
    const { rows } = await bingPageWeeklyRepo.listAggregated(site.id, {
      from: "2026-11-01",
      to: "2026-12-31",
      limit: 10,
      offset: 0,
    });
    expect(rows[0]!.pageId).toBe(page.id);
  });

  it("keeps a daily issue snapshot per day and reads the newest", async () => {
    const { id: userId } = await makeUser();
    const project = await makeProject({
      userId,
      rootUrl: "https://example.com",
    });
    const site = await makeBingSite({ projectId: project.id });
    await bingCrawlIssueRepo.replaceSnapshot(site.id, "2026-12-17", [
      { url: "https://example.com/old", httpCode: 404, issuesFlags: 1 },
    ]);
    await bingCrawlIssueRepo.replaceSnapshot(site.id, "2026-12-18", [
      {
        url: "https://example.com/a",
        httpCode: 404,
        issuesFlags: 1,
        inLinks: 3,
      },
      {
        url: "https://example.com/b",
        httpCode: 500,
        issuesFlags: 2,
        inLinks: 1,
      },
    ]);
    await bingCrawlIssueRepo.replaceSnapshot(site.id, "2026-12-18", [
      {
        url: "https://example.com/a",
        httpCode: 404,
        issuesFlags: 1,
        inLinks: 4,
      },
    ]);
    const latest = await bingCrawlIssueRepo.latestSnapshot(site.id, {
      limit: 10,
      offset: 0,
    });
    expect(latest.capturedOn).toBe("2026-12-18");
    expect(latest.total).toBe(1);
    expect(latest.rows[0]).toMatchObject({
      url: "https://example.com/a",
      inLinks: 4,
    });
  });

  it("cascades every Bing dataset when the site is removed", async () => {
    const { id: userId } = await makeUser();
    const project = await makeProject({
      userId,
      rootUrl: "https://example.com",
    });
    const connection = await makeBingConnection({ userId });
    const site = await makeBingSite({
      projectId: project.id,
      bingConnectionId: connection.id,
    });
    await bingTrafficRepo.upsertRows([
      {
        projectBingSiteId: site.id,
        date: "2026-12-18",
        clicks: 1,
        impressions: 2,
      },
    ]);
    await bingSiteRepo.deleteByProjectIdReturning(project.id);
    expect((await bingTrafficRepo.coverage(site.id)).days).toBe(0);
  });

  it("removes the site with its project and keeps the connection for the user", async () => {
    const { id: userId } = await makeUser();
    const project = await makeProject({
      userId,
      rootUrl: "https://example.com",
    });
    const connection = await makeBingConnection({ userId });
    await makeBingSite({
      projectId: project.id,
      bingConnectionId: connection.id,
    });
    await db.delete(projects).where(eq(projects.id, project.id));
    const sites = await db.select().from(projectBingSites);
    expect(sites).toHaveLength(0);
    const orphan = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from bing_connections`,
    );
    expect(orphan[0]!.n).toBe(1);
  });

  it("leaves pages untouched when a page is deleted but keeps the Bing rows", async () => {
    const { id: userId } = await makeUser();
    const project = await makeProject({
      userId,
      rootUrl: "https://example.com",
    });
    const site = await makeBingSite({ projectId: project.id });
    const page = await makePage({
      projectId: project.id,
      url: "https://example.com/a",
    });
    await bingPageWeeklyRepo.upsertRows([
      {
        projectBingSiteId: site.id,
        periodDate: "2026-12-05",
        pageUrl: "https://example.com/a",
        pageId: page.id,
        clicks: 1,
        impressions: 1,
      },
    ]);
    await db.delete(pages).where(eq(pages.id, page.id));
    const { rows } = await bingPageWeeklyRepo.listAggregated(site.id, {
      from: "2026-11-01",
      to: "2026-12-31",
      limit: 10,
      offset: 0,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.pageId).toBeNull();
  });
});
