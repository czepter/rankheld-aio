// Integration test for the SELECTs of scripts/serp-quality-report.mjs.
// Needs Postgres (TEST_DATABASE_URL). It is written but was NOT run when it was
// added: no database was available.
//
// loadReportData() is not called here on purpose: its start-up check demands
// the role rankheld_agent_ro, which the test database does not use. The
// queries are exercised through the application's own test client instead.
import { expect, it } from "vitest";

import { db } from "#server/db";
import { serpMeasurements, serpRankings } from "#server/db/schema.postgres";
import {
  makeProject,
  makeSerpKeyword,
  makeSerpRanking,
  makeTrackedKeyword,
  makeUser,
} from "#server/test/factories";
import { describeIntegration, withCleanDb } from "#server/test/harness";
import {
  queryDomains,
  queryStream,
  queryUnitDays,
} from "../../../../scripts/lib/serp-quality-queries.mjs";

const AT = new Date("2026-10-05T04:00:00Z");

// The same client the application uses, as a postgres.js tagged template.
const client = db.$client;

async function collect(iterable: AsyncIterable<Record<string, unknown>[]>) {
  const rows: Record<string, unknown>[] = [];
  for await (const chunk of iterable) rows.push(...chunk);
  return rows;
}

function measurement(
  serpKeywordId: number,
  date: string,
  overrides: Partial<typeof serpMeasurements.$inferInsert> = {},
): typeof serpMeasurements.$inferInsert {
  return {
    serpKeywordId,
    date,
    status: "ok",
    depthRequested: 20,
    depthFetched: 20,
    pagesRequested: 2,
    pagesOk: 2,
    failedPages: [],
    provider: "dataforseo",
    providerTaskId: `task-${date}`,
    retryCount: 0,
    startedAt: AT,
    finishedAt: AT,
    ...overrides,
  };
}

const items = [
  { rank: 1, url: "https://a.example/", domain: "a.example", title: "t" },
];

describeIntegration("serp-quality-report queries", () => {
  it("Q1 lists measurements and marks ranking-only rows as unknown_legacy", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "k",
        normalizedKeyword: "k",
      });
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-10-01",
        items,
        providerTaskId: "old",
      });
      await makeSerpRanking({
        serpKeywordId: unit.id,
        date: "2026-10-08",
        items,
      });
      await db.insert(serpMeasurements).values([
        measurement(unit.id, "2026-10-08"),
        measurement(unit.id, "2026-10-09", {
          status: "failed",
          depthFetched: 0,
          providerTaskId: null,
        }),
      ]);

      const rows = await collect(
        queryUnitDays(client, { from: null, to: null }),
      );
      const byDate = new Map(rows.map((r) => [r.date, r]));
      expect(rows).toHaveLength(3);
      expect(byDate.get("2026-10-01")).toMatchObject({
        status: "unknown_legacy",
        depth_requested: null,
        provider_task_id: "old",
      });
      expect(byDate.get("2026-10-08")).toMatchObject({ status: "ok" });
      expect(byDate.get("2026-10-09")).toMatchObject({
        status: "failed",
        provider_task_id: null,
      });

      const bounded = await collect(
        queryUnitDays(client, { from: "2026-10-08", to: "2026-10-08" }),
      );
      expect(bounded).toHaveLength(1);
    });
  });

  it("Q2 returns the root url of every tracking project, inactive rows too", async () => {
    await withCleanDb(async () => {
      const owner = await makeUser();
      const project = await makeProject({
        userId: owner.id,
        cuid: "q2-project",
        rootUrl: "https://www.q2.example/",
      });
      const unit = await makeSerpKeyword({
        keyword: "q2",
        normalizedKeyword: "q2",
      });
      await makeTrackedKeyword({
        projectId: project.id,
        serpKeywordId: unit.id,
        keyword: "q2",
        normalizedKeyword: "q2",
        active: false,
      });

      const rows = (await queryDomains(client)) as Record<string, unknown>[];
      expect(rows).toEqual([
        {
          serp_keyword_id: unit.id,
          keyword: "q2",
          root_url: "https://www.q2.example/",
          project_cuid: "q2-project",
        },
      ]);
    });
  });

  it("Q3 streams ordered by unit and day, with dates as text and failed days kept", async () => {
    await withCleanDb(async () => {
      const first = await makeSerpKeyword({
        keyword: "a",
        normalizedKeyword: "a",
      });
      const second = await makeSerpKeyword({
        keyword: "b",
        normalizedKeyword: "b",
      });
      await makeSerpRanking({
        serpKeywordId: second.id,
        date: "2026-10-08",
        items,
      });
      await makeSerpRanking({
        serpKeywordId: first.id,
        date: "2026-10-10",
        items,
        providerTaskId: "task-2026-10-10",
      });
      await db.insert(serpMeasurements).values([
        measurement(first.id, "2026-10-10"),
        measurement(first.id, "2026-10-09", {
          status: "failed",
          depthFetched: 0,
          providerTaskId: null,
        }),
      ]);

      const rows = await collect(queryStream(client, { from: null, to: null }));
      expect(rows.map((r) => [r.serp_keyword_id, r.date])).toEqual([
        [first.id, "2026-10-09"],
        [first.id, "2026-10-10"],
        [second.id, "2026-10-08"],
      ]);
      expect(rows[0]).toMatchObject({ has_ranking: false, items: null });
      expect(rows[1]).toMatchObject({
        has_ranking: true,
        measurement_task_id: "task-2026-10-10",
        ranking_task_id: "task-2026-10-10",
      });
      expect(rows[2]).toMatchObject({ status: null, has_ranking: true });
      expect(rows[2]!.items).toEqual(items);
    });
  });

  it("Q3 reads more rows than one cursor batch, still ordered", async () => {
    await withCleanDb(async () => {
      const unit = await makeSerpKeyword({
        keyword: "many",
        normalizedKeyword: "many",
      });
      const start = Date.UTC(2025, 0, 1);
      const days = Array.from({ length: 1100 }, (_, i) =>
        new Date(start + i * 86_400_000).toISOString().slice(0, 10),
      );
      await db.insert(serpRankings).values(
        days.map((date) => ({
          serpKeywordId: unit.id,
          date,
          items,
          features: [],
          resultCount: 1,
        })),
      );

      const rows = await collect(queryStream(client, { from: null, to: null }));
      expect(rows).toHaveLength(1100);
      expect(rows.map((r) => r.date)).toEqual(days);
    });
  });
});
